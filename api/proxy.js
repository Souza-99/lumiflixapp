export const config = {
  runtime: 'edge',
};

// --- CONFIGURAÇÕES DE SEGURANÇA ---
const PROXY_KEY = "SUA_CHAVE_SUPER_SECRETA_AQUI"; // Escolha uma senha forte
const ALLOWED_DOMAINS = ["seu-site.com", "anyflixhub.vercel.app"]; // Seus domínios oficiais

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, range',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
};

export default async function handler(req) {
  // 1. Lida com CORS Preflight (necessário para players web)
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const videoUrl = url.searchParams.get('url');
    const key = url.searchParams.get('key');
    const origin = req.headers.get('origin') || req.headers.get('referer') || "";

    // --- TRAVA 1: CHAVE DE API (Previne uso externo direto) ---
    if (key !== PROXY_KEY) {
      return new Response(JSON.stringify({ error: 'Chave de proxy inválida' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // --- TRAVA 2: VERIFICAÇÃO DE DOMÍNIO (Previne uso em outros sites) ---
    const isLocal = req.headers.get('host')?.includes('localhost');
    const isAllowedDomain = ALLOWED_DOMAINS.some(domain => origin.includes(domain));

    if (!isLocal && !isAllowedDomain) {
      return new Response(JSON.stringify({ error: 'Origem não permitida' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!videoUrl) {
      return new Response(JSON.stringify({ error: 'URL do vídeo é obrigatória' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. Prepara a requisição para o servidor de origem do vídeo
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    };

    // Repassa o header de Range (essencial para o vídeo poder ser "pulado" pelo usuário)
    const rangeHeader = req.headers.get('range');
    if (rangeHeader) {
      headers['Range'] = rangeHeader;
    }

    const response = await fetch(videoUrl, { headers });

    // 3. Monta os headers de resposta
    const responseHeaders = new Headers({
      ...corsHeaders,
      'Content-Type': response.headers.get('content-type') || 'video/mp4',
      'Accept-Ranges': 'bytes',
    });

    // Copia headers importantes de streaming da origem para o cliente
    const importantHeaders = ['content-range', 'content-length', 'accept-ranges'];
    importantHeaders.forEach(header => {
      const value = response.headers.get(header);
      if (value) responseHeaders.set(header, value);
    });

    // 4. Retorna o vídeo como stream (pipe)
    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });

  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}
