/**
 * How a run's conversation reaches a provider and how its reply comes back:
 * Anthropic's Messages API with `tools`, the OpenAI-compatible Chat
 * Completions API with `tools`, the hosted editor's bridge with `tools` (when
 * the host announced `aiTools`), and a text protocol for a provider, model or
 * host that carries none of them. Replies from the two HTTP APIs stream when
 * asked (stream.ts), and are read by the same decoders either way.
 *
 * Nothing here reads a store. The loop hands over the turns and the protocol
 * and gets back text and calls in the agent's own shape (types.ts).
 */

import {
  HostedAIError,
  hostedAIToolsVersion,
  hostedAgentRunsVersion,
  isHostedEditor,
  requestHostedAI,
  requestHostedAIReply,
  type HostedAIMessage,
  type HostedAIReply,
} from '@softn/editor-shared/hostedEditor';
import type { ProviderConfig } from '../../types/studio';
import { AIProviderError, isOpenAIHost, isRecord, postProviderJSON, postProviderStream, sanitizeCount } from '../aiProvider';
import { providerEndpoints } from '../providerConnection';
import { AnthropicStream, OpenAIStream, type StreamSink } from './stream';
import { AGENT_TOOLS, agentToolsForMode, anthropicTools, openAITools, TOOL_NAMES, type AgentAppMode } from './tools';
import type { AgentToolCall, AgentTurn, ToolProtocol } from './types';

/**
 * How a request is streamed: `on` asks for a stream with usage in its last
 * event (`stream_options.include_usage` on the OpenAI-compatible API), `plain`
 * asks for a stream without that option (a server that refused it), `off`
 * asks for one whole reply (a server whose stream was refused or unreadable).
 */
export type StreamMode = 'on' | 'plain' | 'off';

export interface AgentRequest {
  system: string;
  turns: AgentTurn[];
  protocol: ToolProtocol;
  model: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxOutputTokens: number;
  /** Default `legacy-ui`. Filters `.ui`-only tools when `web`. */
  appMode?: AgentAppMode;
  /** The hosted planner hands its plan to a separate coder turn before an edit is allowed. */
  planning?: boolean;
  /** Default `off`. */
  stream?: StreamMode;
  /** Where a streamed reply's pieces go as they arrive. */
  sink?: StreamSink;
}

/**
 * What a request cost, the same way whatever the provider: `inputTokens` is
 * the whole prompt, and the cache counts are parts of it — read from the
 * provider's prompt cache, or written to it. (Anthropic reports the three
 * apart and its `input_tokens` excludes both; the OpenAI-compatible API
 * reports the whole prompt with the cached part inside it.)
 */
export interface AgentUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface AgentReply {
  text: string;
  calls: AgentToolCall[];
  status: 'complete' | 'truncated' | 'refused' | 'empty';
  stopReason: string | null;
  usage: AgentUsage;
  /** An Anthropic reply's content, to echo back unchanged. */
  anthropicContent?: unknown[];
  /** The native reply wrote its calls as text: the run should move to the text protocol. */
  wroteCallsAsText?: boolean;
}

/** Whether Studio is the hosted editor and this is the host's own provider. */
function isHosted(provider: Pick<ProviderConfig, 'id'>): boolean {
  return isHostedEditor() && provider.id === 'formlogic';
}

/**
 * The protocol a provider speaks natively, before anything is learned about
 * the model. The hosted editor's bridge carries tool calls only when the
 * host announced it can (`aiTools`); otherwise it carries text.
 */
export function nativeProtocol(provider: Pick<ProviderConfig, 'type' | 'id'>): ToolProtocol {
  if (isHosted(provider)) return hostedAIToolsVersion() >= 1 ? 'hosted' : 'text';
  return provider.type === 'anthropic' ? 'anthropic' : 'openai';
}

/** Older hosts only return the completed reply. */
export function canStream(provider: Pick<ProviderConfig, 'id'>): boolean {
  return !isHosted(provider) || hostedAgentRunsVersion() >= 2;
}

/**
 * Whether a failure is the provider refusing the `tools` field itself —
 * a model or server without tool support — rather than anything else a 400
 * can mean. Read from the provider's own words.
 */
export function isToolsRejection(err: unknown): boolean {
  if (!(err instanceof AIProviderError) || err.kind !== 'http') return false;
  if (err.status !== undefined && ![400, 404, 422, 500, 501].includes(err.status)) return false;
  const words = `${err.detail ?? ''} ${err.message}`;
  return /\b(tools?|tool_choice|tool[_ ]calls?|function[_ ]?call(ing|s)?|functions)\b/i.test(words) &&
    /(not support|unsupported|does not|doesn't|unknown|unrecognized|unexpected|invalid|not allowed|not available|extra (inputs|fields))/i.test(words);
}

/**
 * Whether a tools rejection is one to remember for the provider and model: a
 * refusal of the request as it was written (400, 404, 422), a "not
 * implemented" (501), or the host saying so itself (no status). A 500 is a
 * server failing while it handled the request; its words can read the same,
 * and it can also be one bad moment on a server that takes tools.
 */
export function isDefiniteToolsRejection(err: unknown): boolean {
  return isToolsRejection(err) && err instanceof AIProviderError && err.status !== 500;
}

/**
 * What to do after a streamed request failed: `plain` when the server refused
 * only `stream_options`, `off` when it refused streaming or sent a stream
 * that could not be read, null when the failure has nothing to do with
 * streaming. Checked before isToolsRejection: "streaming is not supported
 * with tools" is answered by not streaming, not by giving up native tools.
 */
export function streamFallback(err: unknown): 'plain' | 'off' | null {
  if (!(err instanceof AIProviderError)) return null;
  if (err.streamFault) return 'off';
  if (err.kind !== 'http' || (err.status !== undefined && ![400, 404, 422, 500, 501].includes(err.status))) return null;
  const words = `${err.detail ?? ''} ${err.message}`;
  if (!/(not support|unsupported|does not|doesn't|unknown|unrecognized|unexpected|invalid|not allowed|not available|extra (inputs|fields)|not permitted)/i.test(words)) return null;
  if (/\bstream_options\b|\binclude_usage\b/i.test(words)) return 'plain';
  if (/\bstream(ing)?\b/i.test(words)) return 'off';
  return null;
}

/** Whether a failure is the provider refusing the output cap the request asked for. */
export function isOutputLimitRejection(err: unknown): boolean {
  if (!(err instanceof AIProviderError) || err.kind !== 'http') return false;
  if (err.status !== undefined && ![400, 422].includes(err.status)) return false;
  return /\bmax[_ ]?(completion[_ ]?|output[_ ]?)?tokens\b|\b(output|completion) tokens\b/i.test(err.detail ?? '');
}

/** No reply's allowance is smaller than this: the least Max output tokens can be set to. */
const SMALLEST_OUTPUT_LIMIT = 256;

/**
 * The most output tokens the model allows, read from the provider's refusal
 * of a request that asked for `sent`, or null when its words name no such
 * number. Providers say it differently ("max_tokens: 32768 > 8192, which is
 * the maximum allowed number of output tokens for …", "This model supports at
 * most 16384 completion tokens, whereas you provided 32768"), so the limit is
 * taken to be the largest whole number in the refusal that is under what was
 * sent. A number that is part of a name (a model id) is not one, and neither
 * is one too small to be a reply's allowance (an error code, "at least 1").
 *
 * A refusal that speaks of the context window or the prompt's size names
 * those, not a limit on output ("This model's maximum context length is 8192
 * tokens and your request has 7232 input tokens"): no number is read from it.
 * The cap that would fit changes with every request, so there is nothing to
 * keep, and one kept would cut every later reply short.
 */
export function outputLimitFrom(err: unknown, sent: number): number | null {
  if (!(err instanceof AIProviderError) || !isOutputLimitRejection(err)) return null;
  if (/context (length|window|size)|\b(input|prompt) tokens\b/i.test(err.detail ?? '')) return null;
  const numbers = [...(err.detail ?? '').matchAll(/(?<![\w.-])\d[\d,]*(?![\w-])/g)]
    .map((match) => Number(match[0].replace(/,/g, '')))
    .filter((n) => Number.isInteger(n) && n >= SMALLEST_OUTPUT_LIMIT && n < sent);
  return numbers.length > 0 ? Math.max(...numbers) : null;
}

export async function sendAgentRequest(provider: ProviderConfig, request: AgentRequest): Promise<AgentReply> {
  if (isHosted(provider)) return sendHosted(request);
  const url = providerEndpoints(provider).chat;
  const protocol = request.protocol;
  const anthropicWire = provider.type === 'anthropic';
  const outputCap = isOpenAIHost(url) ? { max_completion_tokens: request.maxOutputTokens } : { max_tokens: request.maxOutputTokens };

  let body: Record<string, unknown>;
  if (protocol === 'anthropic') {
    body = { model: request.model, max_tokens: request.maxOutputTokens, system: cachedSystem(request.system), tools: cachedTools(anthropicTools(request.appMode)), messages: withCacheBreakpoints(encodeAnthropic(request.turns)) };
  } else if (protocol === 'openai') {
    body = { model: request.model, ...outputCap, tools: openAITools(request.appMode), messages: [{ role: 'system', content: request.system }, ...encodeOpenAI(request.turns)] };
  } else if (anthropicWire) {
    // Text protocol over the provider's plain chat shape.
    body = { model: request.model, max_tokens: request.maxOutputTokens, system: cachedSystem(request.system), messages: withCacheBreakpoints(encodeText(request.turns)) };
  } else {
    body = { model: request.model, ...outputCap, messages: [{ role: 'system', content: request.system }, ...encodeText(request.turns)] };
  }

  const { data, parseErrors } = await post(provider, url, body, request, anthropicWire);
  const reply = anthropicWire ? decodeAnthropic(data, parseErrors) : decodeOpenAI(data);
  return protocol === 'text' ? withTextCalls(reply) : reply;
}

/** Send `body`, streamed when the request asks for it, and answer the reply in the non-streamed shape. */
async function post(
  provider: ProviderConfig,
  url: string,
  body: Record<string, unknown>,
  request: AgentRequest,
  anthropicWire: boolean,
): Promise<{ data: Record<string, unknown>; parseErrors?: Map<unknown, string> }> {
  const mode = request.stream ?? 'off';
  if (mode === 'off') return { data: await postProviderJSON(provider, url, body, { signal: request.signal, timeoutMs: request.timeoutMs }) };
  const streamed = { ...body, stream: true, ...(!anthropicWire && mode === 'on' ? { stream_options: { include_usage: true } } : {}) };
  if (anthropicWire) {
    const assembler = new AnthropicStream(request.sink);
    const result = await postProviderStream(provider, url, streamed, { signal: request.signal, timeoutMs: request.timeoutMs, onEvent: (e) => assembler.accept(e) });
    return result.streamed ? { data: assembler.result(), parseErrors: assembler.parseErrors } : { data: result.data };
  }
  const assembler = new OpenAIStream(request.sink);
  const result = await postProviderStream(provider, url, streamed, { signal: request.signal, timeoutMs: request.timeoutMs, onEvent: (e) => assembler.accept(e) });
  return { data: result.streamed ? assembler.result() : result.data };
}

// ---------------------------------------------------------------------------
// The hosted editor's bridge
// ---------------------------------------------------------------------------

async function sendHosted(request: AgentRequest): Promise<AgentReply> {
  try {
    if (request.protocol !== 'hosted') {
      const content = await requestHostedAI(
        [{ role: 'system', content: request.system }, ...encodeText(request.turns)],
        request.signal,
        { maxOutputTokens: request.maxOutputTokens, onProgress: request.sink?.snapshot },
      );
      return withTextCalls({ text: content, calls: [], status: content.trim() ? 'complete' : 'empty', stopReason: null, usage: { inputTokens: 0, outputTokens: 0 } });
    }
    const reply = await requestHostedAIReply(
      {
        messages: [{ role: 'system', content: request.system }, ...encodeHosted(request.turns)],
        tools: agentToolsForMode(request.appMode).filter(t => !request.planning || t.name === 'update_plan').map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
        maxOutputTokens: request.maxOutputTokens,
      },
      request.signal,
      request.sink?.snapshot,
    );
    // A plain string back means the host passed the request on without its
    // tools: say so the way a provider would, and the run carries on in text.
    if (!reply.structured) throw new AIProviderError('http', 'FormLogic answered without tool calls: tools are not supported by its AI provider.', { detail: 'tools not supported' });
    return decodeHosted(reply);
  } catch (error) {
    if (error instanceof AIProviderError) throw error;
    if (request.signal?.aborted) throw new AIProviderError('cancelled', 'The request was cancelled.');
    const code = error instanceof HostedAIError ? error.code : undefined;
    const msg = error instanceof Error ? error.message : 'FormLogic AI request failed.';
    if (code === 'tools-unsupported') {
      throw new AIProviderError('http', msg, { detail: 'tools not supported (hosted-tools-unsupported)' });
    }
    // Recoverable reply outcomes surfaced by the host as errors on the text bridge (or an
    // older host that sent the error message without a code): return them as structured replies
    // so the agent loop can automatically retry with brief-reasoning / split-work guidance
    // instead of falsely pausing as a network outage.
    if (code === 'reasoning-only' || /finished reasoning without writing a reply/i.test(msg)) {
      return { text: '', calls: [], status: 'empty', stopReason: 'reasoning_only', usage: { inputTokens: 0, outputTokens: 0 } };
    }
    if (code === 'output-truncated' || /reached its output limit before writing a reply/i.test(msg)) {
      return { text: '', calls: [], status: 'truncated', stopReason: 'length', usage: { inputTokens: 0, outputTokens: 0 } };
    }
    if (code === 'refused' || /refused to answer/i.test(msg)) {
      return { text: '', calls: [], status: 'refused', stopReason: 'refusal', usage: { inputTokens: 0, outputTokens: 0 } };
    }
    if (code === 'timeout' || /\btimed out\b/i.test(msg)) {
      throw new AIProviderError('timeout', msg);
    }
    if (code === 'rate-limited' || /\brate[- ]?limit/i.test(msg)) {
      throw new AIProviderError('rate-limited', msg);
    }
    if (
      code === 'network' ||
      /\b(?:not connected|unreachable|offline|did not respond|network error|connection refused|failed to fetch)\b/i.test(msg)
    ) {
      throw new AIProviderError('network', msg);
    }
    throw new AIProviderError('http', msg);
  }
}

/** The conversation in the bridge's neutral shape: assistant tool calls and tool results as they are. */
export function encodeHosted(turns: AgentTurn[]): HostedAIMessage[] {
  const out: HostedAIMessage[] = [];
  for (const turn of turns) {
    if (turn.role === 'user') out.push({ role: 'user', content: turn.text });
    else if (turn.role === 'tool') {
      for (const r of turn.results) out.push({ role: 'tool', toolCallId: r.id, name: r.name, content: r.content, ...(r.isError ? { isError: true } : {}) });
    } else {
      if (!turn.text && turn.calls.length === 0) continue;
      out.push({ role: 'assistant', content: turn.text, ...(turn.calls.length > 0 ? { toolCalls: turn.calls.map((c) => ({ id: c.id, name: c.name, arguments: c.input })) } : {}) });
    }
  }
  return out;
}

export function decodeHosted(reply: HostedAIReply): AgentReply {
  const calls: AgentToolCall[] = reply.toolCalls.map((call) => {
    const id = call.id || unnamedCallId();
    if (typeof call.arguments !== 'string') return { id, name: call.name, input: call.arguments };
    try {
      const parsed: unknown = call.arguments.trim() ? JSON.parse(call.arguments) : {};
      return { id, name: call.name, input: isRecord(parsed) ? parsed : {} };
    } catch (err) {
      return { id, name: call.name, input: {}, parseError: `The arguments were not valid JSON (${err instanceof Error ? err.message : String(err)}). Send the call again with a JSON object.` };
    }
  });
  const stop = reply.stopReason;
  return markTextCalls({
    text: reply.text,
    calls,
    status: stop === 'refusal' || stop === 'content_filter' ? 'refused' : stop === 'max_tokens' || stop === 'length' ? 'truncated' : reply.text.length === 0 && calls.length === 0 ? 'empty' : 'complete',
    stopReason: stop,
    usage: reply.usage ?? { inputTokens: 0, outputTokens: 0 },
  });
}

function withTextCalls(reply: AgentReply): AgentReply {
  const parsed = parseTextToolCalls(reply.text);
  const strippedOnlyThink = parsed.calls.length === 0 && !parsed.text.trim() && /<think>/i.test(reply.text);
  const status =
    parsed.calls.length > 0
      ? (reply.status === 'empty' ? 'complete' : reply.status)
      : !parsed.text.trim() && reply.status === 'complete'
        ? 'empty'
        : reply.status;
  return {
    ...reply,
    text: parsed.text,
    calls: parsed.calls,
    status,
    stopReason: strippedOnlyThink && !reply.stopReason ? 'reasoning_only' : reply.stopReason,
  };
}

// ---------------------------------------------------------------------------
// Anthropic Messages API
// ---------------------------------------------------------------------------

type AnthropicMessage = { role: 'user' | 'assistant'; content: string | unknown[] };

/**
 * Prompt caching. Every request of a run repeats the one before it and adds a
 * step, so the prefix — tools, then the system prompt, then the conversation
 * so far — is marked with cache_control breakpoints and each request pays
 * cache-read rates for what the last one already sent. Four breakpoints, the
 * most a request may carry: the tools, the system prompt (the same across
 * runs; see prompt.ts), the last message of the previous request (what this
 * request is sure to find cached), and this request's last message (what the
 * next one will find). The loop keeps the conversation append-only between
 * compactions (runAgent.ts) so the prefix really does repeat byte for byte.
 */
const EPHEMERAL = { type: 'ephemeral' } as const;

export function cachedSystem(system: string): unknown[] {
  return [{ type: 'text', text: system, cache_control: EPHEMERAL }];
}

function cachedTools<T extends object>(tools: T[]): T[] {
  return tools.map((tool, i) => (i === tools.length - 1 ? { ...tool, cache_control: EPHEMERAL } : tool));
}

/** Mark a message's last block. The block is copied: an echoed reply's blocks are the run's own record. */
function markLast(message: AnthropicMessage): AnthropicMessage {
  const blocks: unknown[] = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
  if (blocks.length === 0) return message;
  const last = blocks[blocks.length - 1];
  if (!isRecord(last) || (last.type === 'text' && !last.text)) return message;
  return { ...message, content: [...blocks.slice(0, -1), { ...last, cache_control: EPHEMERAL }] };
}

/**
 * The conversation with its two message breakpoints: the last message, and
 * the last person-side message before the latest reply — the end of what the
 * previous request sent.
 */
export function withCacheBreakpoints(messages: AnthropicMessage[]): AnthropicMessage[] {
  // One shape for every message, marked or not, so a message reads the same from request to request.
  const out = messages.map((m) => (typeof m.content === 'string' ? { ...m, content: [{ type: 'text', text: m.content }] } : m));
  const last = out.length - 1;
  if (last < 0) return out;
  if (out[last].role === 'user') out[last] = markLast(out[last]);
  let previous = -1;
  for (let i = last - 1; i >= 0; i--) {
    if (out[i].role === 'assistant') {
      for (let j = i - 1; j >= 0; j--) {
        if (out[j].role === 'user') {
          previous = j;
          break;
        }
      }
      break;
    }
  }
  if (previous >= 0) out[previous] = markLast(out[previous]);
  return out;
}

export function encodeAnthropic(turns: AgentTurn[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  const pushUser = (blocks: unknown[]) => {
    const last = out[out.length - 1];
    // Consecutive user content is one message: tool results first, then any text.
    if (last && last.role === 'user') {
      const existing = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content;
      last.content = [...existing, ...blocks];
    } else {
      out.push({ role: 'user', content: blocks });
    }
  };
  for (const turn of turns) {
    if (turn.role === 'user') {
      pushUser([{ type: 'text', text: turn.text }]);
    } else if (turn.role === 'tool') {
      pushUser(turn.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })));
    } else {
      const content: unknown[] = turn.anthropicContent ?? [
        ...(turn.text ? [{ type: 'text', text: turn.text }] : []),
        ...turn.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })),
      ];
      if (content.length === 0) continue;
      out.push({ role: 'assistant', content });
    }
  }
  return out;
}

/** Anthropic's usage, whose input_tokens leaves out what was read from or written to the cache. */
export function anthropicUsage(usage: Record<string, unknown>): AgentUsage {
  const read = sanitizeCount(usage.cache_read_input_tokens);
  const write = sanitizeCount(usage.cache_creation_input_tokens);
  return {
    inputTokens: sanitizeCount(usage.input_tokens) + read + write,
    outputTokens: sanitizeCount(usage.output_tokens),
    ...(read > 0 ? { cacheReadTokens: read } : {}),
    ...(write > 0 ? { cacheWriteTokens: write } : {}),
  };
}

/**
 * The OpenAI-compatible usage, whose prompt_tokens includes the cached part:
 * `prompt_tokens_details.cached_tokens` (OpenAI, and servers that copy it),
 * or `prompt_cache_hit_tokens` (servers that name it so).
 */
export function openAIUsage(usage: Record<string, unknown>): AgentUsage {
  const details = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  const input = sanitizeCount(usage.prompt_tokens);
  const read = Math.min(input, sanitizeCount(details.cached_tokens) || sanitizeCount(usage.prompt_cache_hit_tokens));
  return { inputTokens: input, outputTokens: sanitizeCount(usage.completion_tokens), ...(read > 0 ? { cacheReadTokens: read } : {}) };
}

/** `parseErrors`: per tool_use block of `data.content`, why a streamed call's arguments could not be read. */
export function decodeAnthropic(data: Record<string, unknown>, parseErrors?: Map<unknown, string>): AgentReply {
  const blocks: unknown[] = Array.isArray(data.content) ? [...data.content] : [];
  const texts: string[] = [];
  const calls: AgentToolCall[] = [];
  blocks.forEach((block, index) => {
    if (!isRecord(block)) return;
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
    if (block.type === 'tool_use' && typeof block.name === 'string') {
      // A call sent without an id gets one of its own, as the other decoder gives (see
      // unnamedCallId): it was named by its place in the reply, "call_0" for the first call of
      // every reply. The block echoed back takes the same id, or the result that answers it
      // would be paired with a tool_use that has none.
      const given = typeof block.id === 'string' && block.id ? block.id : null;
      const id = given ?? unnamedCallId();
      if (given === null) blocks[index] = { ...block, id };
      // A streamed call's unreadable arguments are kept by the block as the stream built it.
      const parseError = parseErrors?.get(block);
      calls.push({ id, name: block.name, input: isRecord(block.input) ? block.input : {}, ...(parseError ? { parseError } : {}) });
    }
  });
  const stopReason = typeof data.stop_reason === 'string' ? data.stop_reason : null;
  const usage = isRecord(data.usage) ? data.usage : {};
  const text = texts.join('');
  const reply: AgentReply = {
    text,
    calls,
    status: stopReason === 'refusal' ? 'refused' : stopReason === 'max_tokens' ? 'truncated' : text.length === 0 && calls.length === 0 ? 'empty' : 'complete',
    stopReason,
    usage: anthropicUsage(usage),
    anthropicContent: blocks,
  };
  return markTextCalls(reply);
}

// ---------------------------------------------------------------------------
// OpenAI-compatible Chat Completions
// ---------------------------------------------------------------------------

export function encodeOpenAI(turns: AgentTurn[]): unknown[] {
  const out: unknown[] = [];
  for (const turn of turns) {
    if (turn.role === 'user') out.push({ role: 'user', content: turn.text });
    else if (turn.role === 'tool') {
      for (const r of turn.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.isError ? `Error: ${r.content}` : r.content });
    } else {
      if (!turn.text && turn.calls.length === 0) continue;
      out.push({
        role: 'assistant',
        content: turn.text || null,
        ...(turn.calls.length > 0
          ? { tool_calls: turn.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) }
          : {}),
      });
    }
  }
  return out;
}

let unnamedCallCounter = 0;

/**
 * An id for a tool call the server sent without one. Counted for the life of
 * the page, so no two calls of a run share one: the id is what a result is
 * paired with and what the timeline keeps a step's row by. It used to be the
 * call's place in its reply — "call_0" for the first call of every reply — and
 * each finished step then wrote over the rows of all the steps before it.
 */
function unnamedCallId(): string {
  return `call_s${++unnamedCallCounter}`;
}

export function decodeOpenAI(data: Record<string, unknown>): AgentReply {
  const choice = Array.isArray(data.choices) && isRecord(data.choices[0]) ? data.choices[0] : {};
  const message = isRecord(choice.message) ? choice.message : {};
  const text = typeof message.content === 'string'
    ? message.content
    : Array.isArray(message.content)
      ? message.content.map((b) => (isRecord(b) && typeof b.text === 'string' ? b.text : '')).join('')
      : '';
  const calls: AgentToolCall[] = [];
  if (Array.isArray(message.tool_calls)) {
    for (const raw of message.tool_calls) {
      if (!isRecord(raw)) continue;
      const fn = isRecord(raw.function) ? raw.function : {};
      const name = typeof fn.name === 'string' ? fn.name : '';
      const id = typeof raw.id === 'string' && raw.id ? raw.id : unnamedCallId();
      const args = fn.arguments;
      if (isRecord(args)) {
        calls.push({ id, name, input: args });
        continue;
      }
      try {
        const parsed: unknown = typeof args === 'string' && args.trim() ? JSON.parse(args) : {};
        calls.push({ id, name, input: isRecord(parsed) ? parsed : {} });
      } catch (err) {
        calls.push({ id, name, input: {}, parseError: `The arguments were not valid JSON (${err instanceof Error ? err.message : String(err)}). Send the call again with a JSON object.` });
      }
    }
  }
  const finishReason = typeof choice.finish_reason === 'string' ? choice.finish_reason : null;
  const refused = typeof message.refusal === 'string' && message.refusal.length > 0;
  const reasoning =
    typeof message.reasoning_content === 'string'
      ? message.reasoning_content
      : typeof message.reasoning === 'string'
        ? message.reasoning
        : '';
  const reasoningOnly =
    text.trim().length === 0 &&
    calls.length === 0 &&
    !refused &&
    finishReason !== 'content_filter' &&
    finishReason !== 'length' &&
    reasoning.trim().length > 0;
  const usage = isRecord(data.usage) ? data.usage : {};
  const reply: AgentReply = {
    text,
    calls,
    status: refused || finishReason === 'content_filter' ? 'refused' : finishReason === 'length' ? 'truncated' : text.length === 0 && calls.length === 0 ? 'empty' : 'complete',
    stopReason: reasoningOnly ? 'reasoning_only' : finishReason,
    usage: openAIUsage(usage),
  };
  return markTextCalls(reply);
}

/** Strip leading `<think>...</think>` reasoning blocks emitted by local thinking models. */
function stripLeadingThinkBlocks(raw: string): string {
  return raw.replace(/^(?:\s*<think>[\s\S]*?<\/think>\s*)+/i, '');
}

/** A native reply with no calls whose text is full of text-protocol calls: the model does not use `tools`. */
function markTextCalls(reply: AgentReply): AgentReply {
  if (reply.calls.length > 0) return reply;
  const visible = stripLeadingThinkBlocks(reply.text);
  if (/<tool_call(?:\s+[^>]*\bname\s*=|\s*>)/i.test(visible) || FILE_BLOCK_START.test(visible)) return { ...reply, wroteCallsAsText: true };
  return reply;
}

/**
 * A file block of the single-shot format, which starts a line. One quoted in
 * the middle of a sentence ("your README says to use blocks like <softn-file
 * path=…>") is prose: taken for a write, it switched the run to the text
 * protocol and overwrote the file it named, so any project text the model
 * happened to quote could write over the project.
 */
const FILE_BLOCK_START = /(?:^|\n)[ \t]*<softn-file\s+path=/i;
const FILE_BLOCK = /(?:^|\n)[ \t]*<softn-file\s+path="([^"]+)">([\s\S]*?)<\/softn-file>/g;

/**
 * A `<tool_call>` opening tag (either `<tool_call name="..." ...>` with attributes in any
 * order, or nameless `<tool_call>` carrying a JSON `{"name": "...", "arguments": {...}}` or
 * an XML `<function=name><parameter=k>v</parameter></function>` body) or a closing `</tool_call>` tag.
 */
const CALL_TAG = /<tool_call((?:\s+[A-Za-z_][\w-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)\s*>|<\/tool_call\s*>/gi;

interface CallBlock {
  start: number;
  end: number;
  name: string;
  attributes: string;
  body: string;
}

/** Pull `name="..."` out of a `<tool_call ...>` attribute string, returning the name and remaining attributes. */
function splitCallNameAttribute(rawAttrs: string): { name: string; attributes: string } {
  let name = '';
  const rest = rawAttrs.replace(/\s+name\s*=\s*(?:"([A-Za-z_][\w-]*)"|'([A-Za-z_][\w-]*)')/i, (_m, dq, sq) => {
    if (!name) name = dq ?? sq ?? '';
    return '';
  });
  return { name, attributes: rest };
}

/** Parse the XML tool-call body some local models write (`<function=name><parameter=k>v</parameter></function>`). */
function parseFunctionXmlCall(body: string): { name: string; input: Record<string, unknown> } | null {
  const fnMatch = body.match(/^\s*<function\s*=\s*([A-Za-z_][\w-]*)\s*>([\s\S]*?)<\/function\s*>\s*$/i);
  if (!fnMatch) return null;
  const name = fnMatch[1];
  const inner = fnMatch[2];
  const input: Record<string, unknown> = {};
  const paramRe = /<parameter\s*=\s*([A-Za-z_][\w-]*)\s*>([\s\S]*?)<\/parameter\s*>/gi;
  let lastIndex = 0;
  for (const m of inner.matchAll(paramRe)) {
    const idx = m.index ?? 0;
    if (inner.slice(lastIndex, idx).trim() !== '') return null;
    lastIndex = idx + m[0].length;
    const key = m[1];
    if (Object.hasOwn(input, key)) continue;
    const val = m[2].replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    input[key] = coerce(name, key, val);
  }
  if (inner.slice(lastIndex).trim() !== '') return null;
  return { name, input };
}

/**
 * The `<tool_call>` blocks of a reply that are its own calls, in order. A
 * call written inside another call's value (a file of notes showing an
 * example call) is part of that value: read as a block of its own, its
 * `</tool_call>` ended the call it stood in, and its arguments became that
 * call's, so a note about deleting `index.html` deleted it, or a write meant
 * for one file went to another, cut short. A block whose closing tag is
 * missing ends at the last one after it, as before.
 */
function callBlocks(raw: string): CallBlock[] {
  const blocks: CallBlock[] = [];
  let open: { start: number; bodyStart: number; name: string; attributes: string } | null = null;
  let depth = 0;
  let lastClose: { index: number; end: number } | null = null;
  for (const tag of raw.matchAll(CALL_TAG)) {
    const index = tag.index ?? 0;
    if (tag[0].startsWith('</')) {
      if (!open) continue;
      lastClose = { index, end: index + tag[0].length };
      if (--depth === 0) {
        blocks.push({ start: open.start, end: lastClose.end, name: open.name, attributes: open.attributes, body: raw.slice(open.bodyStart, index) });
        open = null;
        lastClose = null;
      }
      continue;
    }
    const selfClosing = tag[2] === '/';
    const { name, attributes } = splitCallNameAttribute(tag[1] ?? '');
    // A tag is a call's when it names a tool, or is the bare `<tool_call>` that a call written
    // as JSON or as a function follows. One with attributes and no tool's name is neither: it
    // is words about a call (in a file being written, in a note), and is read as text. Taken
    // for an opening tag, it held the block open past the call's own end, and the calls after
    // it were swallowed into this one's content.
    if (!name && (tag[1] ?? '').trim() !== '') continue;
    if (open) {
      if (!selfClosing) depth++;
      continue;
    }
    if (selfClosing) {
      // Closed where it opened: a call only if it names its tool (there is no body to name one).
      if (name) blocks.push({ start: index, end: index + tag[0].length, name, attributes, body: '' });
      continue;
    }
    open = { start: index, bodyStart: index + tag[0].length, name, attributes };
    depth = 1;
  }
  if (open && lastClose) {
    blocks.push({ start: open.start, end: lastClose.end, name: open.name, attributes: open.attributes, body: raw.slice(open.bodyStart, lastClose.index) });
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// The text protocol
// ---------------------------------------------------------------------------

export function encodeText(turns: AgentTurn[]): Array<{ role: 'user' | 'assistant'; content: string }> {
  const out: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const push = (role: 'user' | 'assistant', content: string) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${content}`;
    else out.push({ role, content });
  };
  for (const turn of turns) {
    if (turn.role === 'user') push('user', turn.text);
    else if (turn.role === 'tool') {
      push('user', turn.results.map((r) => `<tool_result name="${r.name}" status="${r.isError ? 'error' : 'ok'}">\n${r.content}\n</tool_result>`).join('\n\n'));
    } else {
      const calls = turn.calls.map((c) => `<tool_call name="${c.name}">\n${JSON.stringify(c.input)}\n</tool_call>`);
      const content = [turn.text, ...calls].filter(Boolean).join('\n\n');
      if (content) push('assistant', content);
    }
  }
  // A conversation must start with the person.
  if (out[0]?.role === 'assistant') out.unshift({ role: 'user', content: 'Continue.' });
  return out;
}

let textCallCounter = 0;

/**
 * Every `<tool_call>` block in a reply, in order, and the reply's text with
 * the blocks removed. The `<arg>` form is read with the next `<arg` or
 * `</tool_call>` as the end of a value, so a value that itself contains the
 * text `</arg>` survives; a JSON body is read as JSON, fenced or not. A
 * block that cannot be read is still a call — answered with why — so the
 * model is told rather than ignored.
 */
export function parseTextToolCalls(raw: string): { text: string; calls: AgentToolCall[] } {
  const source = stripLeadingThinkBlocks(raw);
  const calls: AgentToolCall[] = [];
  // A block, or the self-closing form some models write (`<tool_call name="list_files" prefix="ui/" />`);
  // either may carry arguments as attributes.
  const blocks = callBlocks(source);
  // Every block read leaves the text, however its body turns out: a call
  // left in the text would be shown, and sent back, twice.
  let text = '';
  let from = 0;
  for (const block of blocks) {
    text += source.slice(from, block.start);
    from = block.end;
  }
  text += source.slice(from);
  let match: RegExpExecArray | null;
  for (const block of blocks) {
    const name = block.name;
    const body = block.body;
    const id = `call_t${++textCallCounter}`;
    if (!name) {
      // The XML function format some local models write natively: `<tool_call><function=edit_file><parameter=path>...</parameter></function></tool_call>`.
      const functionXml = parseFunctionXmlCall(body);
      if (functionXml) {
        calls.push({ id, name: functionXml.name, input: functionXml.input });
        continue;
      }
      // Nameless `<tool_call>{"name":"edit_file","arguments":{...}}</tool_call>` format.
      const json = body.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      try {
        const parsed: unknown = json ? JSON.parse(json) : null;
        if (isRecord(parsed) && typeof parsed.name === 'string' && /^[A-Za-z_][\w-]*$/.test(parsed.name.trim())) {
          const callName = parsed.name.trim();
          const rawArgs = parsed.arguments ?? parsed.input ?? parsed.parameters;
          let input: Record<string, unknown> = {};
          if (isRecord(rawArgs)) {
            input = rawArgs;
          } else if (typeof rawArgs === 'string' && rawArgs.trim()) {
            const inner: unknown = JSON.parse(rawArgs);
            if (isRecord(inner)) input = inner;
          }
          calls.push({ id, name: callName, input });
          continue;
        }
      } catch {
        // Fall through to report unreadable JSON call.
      }
      calls.push({ id, name: 'unknown', input: {}, parseError: 'The <tool_call> block was missing a tool name. Write <tool_call name="tool_name"> with <arg> elements or a JSON object.' });
      continue;
    }
    const attributes = parseAttributes(name, block.attributes);
    if (/<arg\s+name\s*=/.test(body)) {
      calls.push({ id, name, input: { ...attributes, ...parseArgs(name, body) } });
      continue;
    }
    const json = body.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    if (!json) {
      calls.push({ id, name, input: attributes });
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(json);
      calls.push({ id, name, input: { ...attributes, ...(isRecord(parsed) ? parsed : {}) } });
    } catch (err) {
      calls.push({ id, name, input: {}, parseError: `The call's body was neither <arg> elements nor a JSON object (${err instanceof Error ? err.message : String(err)}).` });
    }
  }
  // The single-shot format, from a model that learned it: a file block is a
  // write. Read from what is left once the calls are out, so a block inside
  // a call's value (a file that shows the format) is that value, not a write.
  const fileRe = new RegExp(FILE_BLOCK.source, 'g');
  const outside = text;
  while ((match = fileRe.exec(outside)) !== null) {
    calls.push({ id: `call_t${++textCallCounter}`, name: 'write_file', input: { path: match[1].trim(), content: match[2].replace(/^\n/, '').replace(/\n$/, '') } });
    text = text.replace(match[0], '\n');
  }
  // A result the model wrote itself is not a result.
  text = text.replace(/<tool_result[\s\S]*?<\/tool_result>/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { text, calls };
}

/** Arguments written as attributes of the call's tag, typed by the schema. */
function parseAttributes(tool: string, raw: string | undefined): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const m of (raw ?? '').matchAll(/([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    input[m[1]] = coerce(tool, m[1], (m[2] ?? m[3]).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  }
  return input;
}

/**
 * A call's own `<arg>` elements: not those of a call written inside one of
 * its values, which belong to that value. And the first of a name is the
 * argument: a later one is text in a value, and taken as the argument it
 * sent a write to a path the call never named.
 */
function parseArgs(tool: string, body: string): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  const starts: RegExpMatchArray[] = [];
  let depth = 0;
  for (const tag of body.matchAll(/<arg\s+name\s*=\s*["']([A-Za-z_][\w-]*)["']\s*>|<tool_call\s+name\s*=[^>]*?(\/?)>|<\/tool_call\s*>/g)) {
    if (tag[0].startsWith('<arg')) {
      if (depth === 0) starts.push(tag);
    } else if (tag[0].startsWith('</')) {
      depth = Math.max(0, depth - 1);
    } else if (tag[2] !== '/') {
      depth++;
    }
  }
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const from = (start.index ?? 0) + start[0].length;
    const to = i + 1 < starts.length ? (starts[i + 1].index ?? body.length) : body.length;
    let value = body.slice(from, to);
    value = value.replace(/\s*$/, '');
    value = value.replace(/<\/arg\s*>$/, '');
    // One newline straight after the tag and before the close is formatting.
    value = value.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    if (Object.hasOwn(input, start[1])) continue;
    input[start[1]] = coerce(tool, start[1], value);
  }
  return input;
}

/** A raw `<arg>` value as the schema's type, when the schema says it is not a string. */
function coerce(tool: string, name: string, value: string): unknown {
  if (!TOOL_NAMES.has(tool)) return value;
  const type = argType(tool, name);
  if (type === 'string' || type === undefined) return value;
  const trimmed = value.trim();
  if (type === 'boolean') return trimmed === 'true';
  if (type === 'integer' || type === 'number') {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}


function argType(tool: string, name: string): string | undefined {
  return AGENT_TOOLS.find((t) => t.name === tool)?.inputSchema.properties[name]?.type;
}
