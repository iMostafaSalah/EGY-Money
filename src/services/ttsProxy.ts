export const ALLOWED_TTS_VOICES = ['Zeina', 'Zayd', 'Hala'] as const;
export type AllowedTtsVoice = (typeof ALLOWED_TTS_VOICES)[number];

export interface TtsParams {
  text: string;
  voice: AllowedTtsVoice;
}

export function validateTtsParams(urlInput: string | URL): TtsParams | { error: string; status: number } {
  const url = typeof urlInput === 'string' ? new URL(urlInput, 'http://localhost') : urlInput;
  const rawText = (url.searchParams.get('text') ?? '').trim();
  if (!rawText) {
    return { error: 'Missing required "text" query parameter.', status: 400 };
  }
  const text = rawText.slice(0, 200);
  const requestedVoice = url.searchParams.get('voice') ?? 'Zeina';
  const voice: AllowedTtsVoice = (ALLOWED_TTS_VOICES as readonly string[]).includes(requestedVoice)
    ? (requestedVoice as AllowedTtsVoice)
    : 'Zeina';
  return { text, voice };
}

async function fetchUpstreamAudio(url: string, referer?: string): Promise<ArrayBuffer | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8',
    };
    if (referer) headers['Referer'] = referer;
    const res = await fetch(url, { signal: controller.signal, headers });
    clearTimeout(timer);
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType && !contentType.includes('audio') && !contentType.includes('octet-stream')) {
      return null;
    }
    const buf = await res.arrayBuffer();
    return buf.byteLength > 256 ? buf : null;
  } catch {
    return null;
  }
}

export async function handleTtsRequest(request: Request): Promise<Response> {
  const parsed = validateTtsParams(new URL(request.url));
  if ('error' in parsed) {
    return new Response(JSON.stringify({ error: parsed.error }), {
      status: parsed.status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  const encoded = encodeURIComponent(parsed.text);
  const pollyUrl = `https://api.streamelements.com/kappa/v2/speech?voice=${parsed.voice}&text=${encoded}`;
  const googleUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ar&q=${encoded}`;

  const bytes =
    (await fetchUpstreamAudio(pollyUrl, 'https://streamelements.com/')) ??
    (await fetchUpstreamAudio(googleUrl, 'https://translate.google.com/'));
  if (!bytes) {
    return new Response(JSON.stringify({ error: 'Upstream TTS unavailable' }), {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': 'audio/mpeg',
      'cache-control': 'public, max-age=3600',
    },
  });
}
