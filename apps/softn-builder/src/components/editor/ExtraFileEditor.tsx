/**
 * ExtraFileEditor - Edit ANY backend or project file stored in `source.extraEntries`
 * (PHP, Rust, Python, SQL, Go, JS/TS, TOML, YAML, JSON, .htaccess, Markdown, etc.)
 * and preview/play bundled image, audio, and video files directly inside Builder.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { strToU8 } from 'fflate';
import { assetObjectUrl } from '@softn/core/authoring';
import { useProjectStore } from '../../stores/projectStore';
import { sizeWords } from '../../utils/addAssets';
import { startsWithByteOrderMark } from '../../utils/bundleExporter';
import { isSettingsFile } from '../../utils/settingsFiles';
import { CodeEditor } from './CodeEditor';
import { SettingsFile } from './SettingsFile';
import { codeLanguageFor } from './logicLanguage';

const IMAGE_RE = /\.(?:png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i;
const AUDIO_RE = /\.(?:mp3|wav|ogg|oga|flac|m4a|aac|opus)$/i;
const VIDEO_RE = /\.(?:mp4|m4v|webm|ogv|mov)$/i;
const BINARY_RE = /\.(?:woff2?|ttf|otf|eot|wasm|db|sqlite3?|zip|gz|tar|7z|rar|pdf|bin|dat|glb|exe|dll|so|dylib|pyc|o|a)$/i;

function isUtf8Text(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.byteLength, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) return false;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function encodeWithOptionalBom(text: string, bom: boolean): Uint8Array {
  const body = strToU8(text);
  if (!bom) return body;
  const out = new Uint8Array(3 + body.length);
  out[0] = 0xef;
  out[1] = 0xbb;
  out[2] = 0xbf;
  out.set(body, 3);
  return out;
}

function mediaMimeFor(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    opus: 'audio/opus',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    ogv: 'video/ogg',
    mov: 'video/quicktime',
  };
  return map[ext] ?? 'application/octet-stream';
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--ink-2)',
  },
  /* What a file that is not text has over it: its size, and the way to a copy of it. */
  head: {
    minHeight: 40,
    gap: 8,
    padding: '6px 16px',
    borderBottom: '1px solid var(--line-soft)',
    display: 'flex',
    alignItems: 'center',
  },
  meta: {
    fontSize: 12,
    color: 'var(--dim)',
    marginRight: 'auto',
  },
  editorWrapper: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
  },
  mediaStage: {
    flex: 1,
    minHeight: 0,
    overflow: 'auto',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 14,
  },
  image: {
    maxWidth: '100%',
    maxHeight: '65vh',
    objectFit: 'contain',
    borderRadius: 8,
    border: '1px solid var(--line-soft)',
  },
  audioCard: {
    width: 'min(100%, 420px)',
    padding: '18px 20px',
    borderRadius: 12,
    background: 'var(--ink)',
    border: '1px solid var(--line-soft)',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  video: {
    maxWidth: '100%',
    maxHeight: '65vh',
    borderRadius: 10,
    background: '#000',
  },
  empty: {
    padding: 24,
    color: 'var(--dim)',
    fontSize: 13,
    lineHeight: 1.55,
  },
};

export function ExtraFileEditor({ path }: { path: string }) {
  const bytes = useProjectStore((state) => state.source.extraEntries.get(path));
  const setExtraEntry = useProjectStore((state) => state.setExtraEntry);

  const isImage = IMAGE_RE.test(path);
  const isSvg = /\.svg$/i.test(path);
  const isAudio = AUDIO_RE.test(path);
  const isVideo = VIDEO_RE.test(path);
  const isSqlite = /\.(?:db|sqlite3?)$/i.test(path);

  const [svgEdit, setSvgEdit] = useState(false);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);

  useEffect(() => {
    setSvgEdit(false);
  }, [path]);

  useEffect(() => {
    if (!bytes || (!isImage && !isAudio && !isVideo)) {
      setMediaUrl(null);
      return;
    }
    const url = isImage
      ? assetObjectUrl(path, Uint8Array.from(bytes))
      : URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: mediaMimeFor(path) }));
    setMediaUrl(url);
    return () => {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [bytes, path, isImage, isAudio, isVideo]);

  const decoded = useMemo(() => {
    if (!bytes) return null;
    if ((isImage && !isSvg) || isAudio || isVideo || BINARY_RE.test(path)) return null;
    if (!isUtf8Text(bytes)) return null;
    return {
      text: new TextDecoder().decode(bytes),
      bom: startsWithByteOrderMark(bytes),
    };
  }, [bytes, path, isImage, isSvg, isAudio, isVideo]);

  if (!bytes && isSettingsFile(path)) return <SettingsFile path={path} />;
  if (!bytes) {
    return (
      <div style={styles.container}>
        <div style={styles.empty}>
          File <code>{path}</code> is no longer in the project. Choose another file in the Files panel.
        </div>
      </div>
    );
  }

  const handleDownload = () => {
    const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = path.split('/').pop() || 'file';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const showingCode = decoded !== null && (!isImage || (isSvg && svgEdit));

  return (
    <div style={styles.container} data-extra-editor={path}>
      {/* Its name is in its tab, which closes it, and it is deleted in the list of files. */}
      {(!showingCode || isSvg) && (
        <div style={styles.head}>
          <span style={styles.meta}>{sizeWords(bytes.byteLength)}</span>
          {isSvg && decoded && (
            <button type="button" className="bl-btn bl-btn-sm" onClick={() => setSvgEdit((v) => !v)}>
              {svgEdit ? 'Show the picture' : 'Change its code'}
            </button>
          )}
          <button type="button" className="bl-btn bl-btn-sm" onClick={handleDownload}>
            Download a copy
          </button>
        </div>
      )}

      {showingCode && (
        <div style={styles.editorWrapper}>
          <CodeEditor
            value={decoded.text}
            onChange={(next) => setExtraEntry(path, encodeWithOptionalBom(next, decoded.bom))}
            language={codeLanguageFor(path)}
            height="100%"
          />
        </div>
      )}

      {!showingCode && isImage && mediaUrl && (
        <div style={styles.mediaStage}>
          <img src={mediaUrl} alt={path} style={styles.image} />
        </div>
      )}

      {!showingCode && isAudio && mediaUrl && (
        <div style={styles.mediaStage}>
          <div style={styles.audioCard}>
            <strong style={{ fontFamily: 'var(--mono)', fontSize: 13 }}>{path.split('/').pop()}</strong>
            <audio controls preload="metadata" src={mediaUrl} style={{ width: '100%' }}>
              This browser cannot play this sound.
            </audio>
          </div>
        </div>
      )}

      {!showingCode && isVideo && mediaUrl && (
        <div style={styles.mediaStage}>
          <video controls preload="metadata" src={mediaUrl} style={styles.video}>
            This browser cannot play this video.
          </video>
        </div>
      )}

      {!showingCode && !isImage && !isAudio && !isVideo && (
        <div style={styles.empty}>
          <p>
            This file is not text, so it cannot be changed here. It goes into the app as it is.
          </p>
          {isSqlite && (
            <p style={{ marginTop: 8 }}>
              It is a database: its tables and rows are in <strong>Data</strong>, above.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
