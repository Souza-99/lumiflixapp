// api/cakto-webhook.js - Webhook Premium (Assinaturas)

// --- CONFIGURAÇÃO E UTILS ---
const logger = {
    info: console.log,
    error: console.error,
    warn: console.warn
};

const BASEROW_BASE_URL = 'http://213.199.56.115/api/database/rows/table/';
const USERS_TABLE_ID = process.env.BASEROW_TABLE_ID; 
const BASEROW_TOKEN = process.env.BASEROW_TOKEN;

// --- FUNÇÕES DE INTERAÇÃO COM O BASEROW (Autocontidas) ---

/**
 * Função de requisição genérica com tratamento de erro detalhado.
 */
async function baserowRequest(endpoint, options = {}) {
    if (!BASEROW_TOKEN) {
        logger.error('API Token não configurado (BASEROW_TOKEN)');
        throw new Error('Erro de Configuração: BASEROW_TOKEN ausente.');
    }

    const url = `${BASEROW_BASE_URL}${USERS_TABLE_ID}/${endpoint}`;
    
    const defaultHeaders = {
        'Authorization': `Token ${BASEROW_TOKEN}`,
        'Content-Type': 'application/json',
    };

    const response = await fetch(url, {
        ...options,
        headers: {
            ...defaultHeaders,
            ...options.headers,
        },
    });

    if (response.ok) {
        try {
            return await response.json();
        } catch (e) {
            return response;
        }
    } else {
        let errorData = {};
        try {
            errorData = await response.json();
        } catch (e) {}
        
        const errorDetails = errorData.detail || errorData.error || response.statusText;
        const fullErrorMsg = `Baserow API Falhou [${response.status}]: ${errorDetails}`;
        
        logger.error(`Erro na API Baserow (${response.status}):`, JSON.stringify(errorData));
        
        throw new Error(fullErrorMsg);
    }
}

/**
 * Busca linhas por filtro de e-mail.
 */
async function baserowGetRowByEmail(email) {
    const emailField = 'Email'; 
    const filterQuery = `filter__${emailField}__equal=${encodeURIComponent(email)}`;
    const endpoint = `?user_field_names=true&${filterQuery}`;

    const result = await baserowRequest(endpoint, { method: 'GET' });
    return result.results || [];
}

/**
 * Atualiza uma linha existente (PATCH).
 */
async function baserowUpdateRow(rowId, payload) {
    const endpoint = `${rowId}/?user_field_names=true`;

    return baserowRequest(endpoint, {
        method: 'PATCH', 
        body: JSON.stringify(payload),
    });
}

/**
 * Cria uma nova linha (POST).
 */
async function baserowCreateRow(payload) {
    const endpoint = `?user_field_names=true`;

    return baserowRequest(endpoint, {
        method: 'POST', 
        body: JSON.stringify(payload),
    });
}
// --- LÓGICA DE NEGÓCIO DO WEBHOOK PREMIUM ---

async function updateBaserowSubscription(caktoPayload) {
    const { event, data } = caktoPayload;
    
    if (!data || !data.customer || !data.customer.email) {
        throw new Error('Dados de cliente ausentes no payload.');
    }
    
    const customerEmail = data.customer.email;
    
    // --- 1. Mapeamento de Status da Cakto para o SaaS ---
    let saasStatus = 'PENDING';
    let newPremiumStatus = false;
    let newPuxadorStatus = false; 
    
    const paidAt = data.paidAt;
    const createdAt = data.createdAt;
    
    // Helper para garantir formato YYYY-MM-DD rigoroso
    const formatDateToYMD = (dateString) => {
        if (!dateString) return null;
        return dateString.split('T')[0];
    };

    // Formata a data de Pagamento e Vencimento rigorosamente
    const paymentDateFormatted = formatDateToYMD(paidAt || createdAt);
    const vencimentoFormatted = formatDateToYMD(data.subscription?.next_payment_date) || paymentDateFormatted;

    if (!paymentDateFormatted) {
        logger.warn('ERRO: Data de Pagamento e Data de Criação ausentes no payload da Cakto.');
    }
    
    // Lógica de Estado da Assinatura
    if ((event === 'purchase_approved' || event === 'subscription_created') && data.status === 'paid' || 
        event === 'subscription_renewed' && data.status === 'paid') {
        
        saasStatus = 'ACTIVE';
        newPremiumStatus = true;
    } else if (event === 'subscription_renewal_refused') {
        saasStatus = 'BLOCKED_DUE_TO_FAILURE';
        newPremiumStatus = true; 
    } else if (event === 'subscription_canceled' || data.status === 'refunded' || data.status === 'chargedback') {
        saasStatus = 'CANCELED';
        newPremiumStatus = false;
    } else if (data.status === 'waiting_payment') { 
        saasStatus = 'AWAITING_PAYMENT';
        newPremiumStatus = false;
    }

    if (newPremiumStatus) {
        newPuxadorStatus = true; // Premium ativa Puxador
    }
    
    // --- 2. PESQUISAR (READ) O REGISTRO PELO EMAIL ---
    logger.info(`Buscando registro no Baserow para: ${customerEmail}`);
    
    const searchResults = await baserowGetRowByEmail(customerEmail);

    // --- 3. PREPARAR DADOS BASE (Comuns para Criação ou Atualização) ---
    const payloadBase = {
        'Email': data.customer.email,
        'Nome': data.customer.name,
        'Premium': newPremiumStatus,
        'Status': data.status,
        'Evento': event,
        'Ciclo': data.subscription_period || 1,
    };

    // --- 4. DECIDIR ENTRE CRIAR OU ATUALIZAR ---
    if (searchResults.length === 0) {
        logger.info(`Cliente ${customerEmail} não encontrado. Criando novo registro...`);
        
        // Dados específicos para criação
        const createPayload = {
            ...payloadBase,
            'Pagamento': paymentDateFormatted,
            'Vencimento': vencimentoFormatted,
            'Dias': data.subscription?.recurrence_period || 30
        };

        await baserowCreateRow(createPayload);
        logger.info(`✅ Usuário ${customerEmail} CRIADO com sucesso. Status SaaS: ${saasStatus}, Premium: ${newPremiumStatus}`);

    } else {
        const userData = searchResults[0];
        const rowIdToUpdate = userData.id;

        // Dados específicos para atualização (mantendo fallbacks do banco)
        const updatePayload = {
            ...payloadBase,
            'Pagamento': paymentDateFormatted || userData.Pagamento,
            'Vencimento': vencimentoFormatted || userData.Vencimento || paymentDateFormatted,
            'Dias': data.subscription?.recurrence_period || userData.Dias,
        };

        await baserowUpdateRow(rowIdToUpdate, updatePayload);
        logger.info(`✅ Usuário ${customerEmail} (ID: ${rowIdToUpdate}) ATUALIZADO. Status SaaS: ${saasStatus}, Premium: ${newPremiumStatus}`);
    }
}


// --- FUNÇÃO EXPORTADA DO VERCELL WEBHOOK ---
export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(405).json({ detail: 'Método não permitido.' });
    }

    const expectedSecret = process.env.CAKTO_WEBHOOK_SECRET;
    const payload = req.body;

    // 1. Segurança: Validar Segredo
    if (!expectedSecret || payload.secret !== expectedSecret) {
        logger.warn(`Webhook Premium INVÁLIDO. Chave de segurança incorreta.`);
        return res.status(403).json({ detail: 'Chave de segurança inválida.' });
    }

    try {
        await updateBaserowSubscription(payload);
        
        return res.status(200).json({ detail: 'Webhook processado com sucesso.' });

    } catch (error) {
        logger.error('Falha crítica durante o processamento do Webhook Premium:', error);
        
        return res.status(500).json({ 
            detail: "Erro interno. Verifique os logs do Vercel para a causa raiz da falha no Baserow." 
        });
    }
}
