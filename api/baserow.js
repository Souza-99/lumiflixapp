export default async function handler(req, res) {
  // Configuração de CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  // Handle OPTIONS (pre-flight)
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  // 1. Pegamos URL e Token da QUERY (parâmetros da URL)
  const { url, token, method = "GET" } = req.query;

  // 2. Pegamos os dados do usuário do BODY (corpo da requisição)
  // O Vercel geralmente já faz o parse do JSON automaticamente em req.body
  const bodyData = req.body;

  if (!url || !token) {
    return res.status(400).json({ error: "URL ou Token não fornecidos." });
  }

  const decodedUrl = decodeURIComponent(url);
  const httpMethod = method.toUpperCase();
  
  const headers = {
    Authorization: "Token " + token,
    "Content-Type": "application/json"
  };

  const options = {
    method: httpMethod,
    headers,
  };

  // Tratamento do corpo da requisição para enviar ao Baserow
  // Verificamos se há dados em bodyData e se não é um DELETE ou GET
  if (httpMethod !== "DELETE" && httpMethod !== "GET" && bodyData) {
    try {
      // Se o req.body já vier como objeto (padrão do Vercel), transformamos em string
      // Se vier como string, enviamos direto
      options.body = typeof bodyData === 'object' ? JSON.stringify(bodyData) : bodyData;
    } catch (err) {
      return res.status(400).json({ 
        error: "Erro ao processar o corpo da requisição.",
        details: err.message
      });
    }
  }

  try {
    const response = await fetch(decodedUrl, options);
    
    // Respostas DELETE bem-sucedidas geralmente são vazias (204)
    if (httpMethod === "DELETE" && response.status === 204) {
      return res.status(204).end();
    }

    // Para outras respostas, tentamos parsear como JSON
    const responseText = await response.text();
    
    if (!responseText) {
      return res.status(response.status).end();
    }

    try {
      const json = JSON.parse(responseText);
      return res.status(response.status).json(json);
    } catch {
      return res.status(response.status).send(responseText);
    }
  } catch (error) {
    console.error("Erro no proxy:", error);
    return res.status(500).json({ 
      error: "Erro interno no proxy",
      details: error.message
    });
  }
}
