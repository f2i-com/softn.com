import { afterEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { createSubmission, type SubmissionView } from '../src/lib/agentSubmission';
import { publish } from '../src/lib/api';

vi.mock('../src/lib/api', async importOriginal => ({
  ...await importOriginal<typeof import('../src/lib/api')>(), publish:vi.fn(),
}));

async function start() {
  const controller = new AbortController();
  let view: SubmissionView = {phase:'waiting'};
  const {tools,approve} = createSubmission({
    signal:controller.signal, changed:next => {view=next;},
    categories:[{id:'games',subcategories:['puzzle']}],
  });
  const status = () => tools[0].execute({}) as Promise<{submissionId:string; phase:string}>;
  const request = {submissionId:(await status()).submissionId,requestId:'r1',name:'Almanac',category:'games',html:'<h1>Hi</h1>'};
  const submit = (extra: Record<string,unknown> = {}, signal?: AbortSignal) => tools[1].execute({...request,...extra},signal);
  return {controller,request,submit,status,tools,approve,view:() => view};
}

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('one public listing per directory grant', () => {
  it('rejects unreviewed powers, stale sessions, invalid categories, images and cancelled calls', async () => {
    const {tools,request,submit,approve} = await start();
    expect(await tools[0].execute({editKey:'secret'})).toMatchObject({code:'INVALID_INPUT'});
    expect(await submit({adminKey:'secret'})).toMatchObject({code:'INVALID_INPUT'});
    expect(await submit({submissionId:'expired'})).toMatchObject({code:'WRONG_MOUNT'});
    expect(await submit({subcategory:'other'})).toMatchObject({code:'INVALID_CATEGORY'});
    expect(await submit({name:'hello\u202Etxt'})).toMatchObject({code:'INVALID_INPUT'});
    expect(await submit({thumbnailBase64:btoa('<svg width="32"/>')})).toMatchObject({code:'INVALID_INPUT'});
    expect(await submit({},AbortSignal.abort())).toMatchObject({code:'CANCELLED'});
    expect(await tools[1].execute(Object.defineProperty(request,'tags',{get:() => {throw Error('unsafe');}}))).toMatchObject({code:'INVALID_INPUT'});
    await approve();
    expect(publish).not.toHaveBeenCalled();
  });

  it('shows manifest defaults and binds approval to the actual decoded archive', async () => {
    const {request,tools,view} = await start();
    const manifest = {name:'Existing',version:'1',main:'index.html',author:{name:'Original author'},description:'Inherited description'};
    const bytes = zipSync({'manifest.json':strToU8(JSON.stringify(manifest)),'index.html':strToU8('Hello')});
    const input: Partial<typeof request> = {...request};
    delete input.html;
    const supplied = {...input,author:' ',description:'0',bundleBase64:btoa(String.fromCharCode(...bytes))};
    expect(await tools[1].execute(supplied)).toMatchObject({phase:'pending_approval'});
    expect(view().review?.fields).toMatchObject({name:'Almanac',author:'Original author',description:'Inherited description',hosting:'browser'});
    expect(view().review?.fields.bundle.size).toBe(bytes.length);
    expect(publish).not.toHaveBeenCalled();
  });

  it('closes admission before awaiting inspection and prevents approval after revocation', async () => {
    const {controller,submit,approve} = await start();
    const first = submit();
    expect(await submit()).toMatchObject({code:'BUSY'});
    expect(await first).toMatchObject({phase:'pending_approval'});
    expect(await submit({requestId:'r2'})).toMatchObject({code:'SESSION_LIMIT'});
    controller.abort();
    expect(await submit()).toMatchObject({code:'REVOKED'});
    await approve();
    expect(publish).not.toHaveBeenCalled();
  });

  it('never retries an ambiguous upload or leaks directory errors to tools', async () => {
    const {submit,approve,status} = await start();
    await submit();
    vi.mocked(publish).mockRejectedValueOnce(new Error('private'));
    await Promise.all([approve(),approve()]);
    expect(await status()).toMatchObject({phase:'outcome_unknown'});
    expect(JSON.stringify(await submit())).not.toContain('private');
    await approve();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('times out an unresponsive upload even after tool access ends', async () => {
    const {submit,approve,view,controller} = await start();
    await submit();
    vi.useFakeTimers();
    vi.mocked(publish).mockImplementationOnce((_,signal) => new Promise((_,reject) => {
      signal?.addEventListener('abort',() => reject(Error('timeout')));
    }));
    const pending = approve();
    controller.abort();
    expect(view().phase).toBe('publishing');
    await vi.advanceTimersByTimeAsync(120_001);
    await pending;
    expect(view().phase).toBe('outcome_unknown');
  });

  it('bounds failed validations and tool-call rate', async () => {
    const {submit,status} = await start();
    for (let i=0; i<5; i++) expect(await submit({html:' '})).toMatchObject({code:'INVALID_INPUT'});
    expect(await submit()).toMatchObject({code:'SESSION_LIMIT'});
    for (let i=0; i<3; i++) await status();
    expect(await status()).toMatchObject({code:'BUSY'});
  });
});
