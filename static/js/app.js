/**
 * Stock Trading Platform - Main JavaScript Application
 * Handles real-time stock data, trading, and UI interactions
 */

// ============== Configuration ==============
const API_BASE_URL = 'http://localhost:8000/api';
let authToken = localStorage.getItem('authToken');
let currentUser = null;
let isLoggingOut = false;
let searchTimeout = null;
let selectedStock = null;

// ============== Authentication ==============

async function login(email, password) {
    try {
        const formData = new FormData();
        formData.append('username', email);
        formData.append('password', password);

        const response = await fetch(`${API_BASE_URL}/auth/login`, {
            method: 'POST',
            body: formData
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.detail || 'Invalid credentials');
        }

        const data = await response.json();
        authToken = data.access_token;
        localStorage.setItem('authToken', authToken);

        // Hide login modal FIRST
        hideLoginModal();

        // Then load user data
        try {
            await loadUserProfile();
        } catch (e) {
            console.log('Profile load error (non-critical):', e);
        }

        // Load dashboard
        loadDashboard().catch(e => console.log('Dashboard load error:', e));

        showNotification('Login successful! Welcome back.', 'success');
    } catch (error) {
        showNotification('Login failed: ' + error.message, 'error');
    }
}

async function register(email, username, password, fullName) {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email,
                username,
                password,
                full_name: fullName
            })
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.detail || 'Registration failed');
        }

        showNotification('Registration successful! Please login.', 'success');
        switchAuthTab('login');
    } catch (error) {
        showNotification('Registration failed: ' + error.message, 'error');
    }
}

async function loadUserProfile() {
    if (!authToken) return;

    try {
        const response = await fetch(`${API_BASE_URL}/auth/me`, {
            headers: { 'Authorization': `Bearer ${authToken}` }
        });

        if (response.ok) {
            currentUser = await response.json();
            document.getElementById('userName').textContent = currentUser.username || 'User';
        }
    } catch (error) {
        console.error('Failed to load user profile:', error);
    }
}

function logout() {
    if (isLoggingOut) return;
    isLoggingOut = true;

    localStorage.removeItem('authToken');
    authToken = null;
    currentUser = null;

    document.getElementById('loginModal').classList.add('active');
    document.getElementById('userName').textContent = 'User';

    const loginEmail = document.getElementById('loginEmail');
    const loginPassword = document.getElementById('loginPassword');
    if (loginEmail) loginEmail.value = '';
    if (loginPassword) loginPassword.value = '';

    showNotification('Logged out successfully', 'info');

    setTimeout(() => { isLoggingOut = false; }, 500);
}

// ============== API Helper ==============

async function apiCall(endpoint, options = {}) {
    if (!authToken) {
        throw new Error('Not authenticated');
    }

    const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authToken}`,
        ...options.headers
    };

    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        ...options,
        headers
    });

    if (response.status === 401) {
        if (!isLoggingOut) {
            console.log('Session expired, please login again');
        }
        throw new Error('Session expired');
    }

    if (!response.ok) {
        let errorMsg = 'API request failed';
        try {
            const error = await response.json();
            errorMsg = error.detail || errorMsg;
        } catch (e) { }
        throw new Error(errorMsg);
    }

    return await response.json();
}

// ============== Dashboard ==============

async function loadDashboard() {
    if (!authToken) return;

    try {
        const portfolio = await apiCall('/trading/portfolio');
        updatePortfolioStats(portfolio);
    } catch (error) {
        console.log('Portfolio load error:', error.message);
        setDefaultPortfolioStats();
    }

    // Load market movers using real-time API
    loadMarketMovers().catch(e => console.log('Market movers error:', e));
    loadAIInsights().catch(e => console.log('AI insights error:', e));
}

function setDefaultPortfolioStats() {
    document.getElementById('portfolioValue').textContent = '₹10,00,000.00';
    document.getElementById('cashBalance').textContent = '₹10,00,000.00';
    document.getElementById('activePositions').textContent = '0';
    document.getElementById('totalPnL').textContent = '₹0.00';
    document.getElementById('pnlPercent').textContent = '0.00%';
}

function updatePortfolioStats(portfolio) {
    if (!portfolio) {
        setDefaultPortfolioStats();
        return;
    }

    document.getElementById('portfolioValue').textContent = formatCurrency(portfolio.total_portfolio_value || 1000000);
    document.getElementById('cashBalance').textContent = formatCurrency(portfolio.cash_balance || 1000000);
    document.getElementById('activePositions').textContent = portfolio.num_positions || 0;

    const pnl = portfolio.pnl || { total_pnl: 0, pnl_percent: 0 };
    document.getElementById('totalPnL').textContent = formatCurrency(pnl.total_pnl || 0);

    const pnlPercent = document.getElementById('pnlPercent');
    pnlPercent.textContent = `${(pnl.pnl_percent || 0).toFixed(2)}%`;
    pnlPercent.className = 'stat-change ' + ((pnl.pnl_percent || 0) >= 0 ? 'positive' : 'negative');
}

// ============== Real-time Market Data ==============

async function loadMarketMovers() {
    try {
        // Use real-time API for market movers
        const [gainersData, losersData] = await Promise.all([
            apiCall('/realtime/movers?mover_type=gainers&limit=5'),
            apiCall('/realtime/movers?mover_type=losers&limit=5')
        ]);

        displayRealtimeMovers('topGainers', gainersData.stocks || []);
        displayRealtimeMovers('topLosers', losersData.stocks || []);
    } catch (error) {
        console.log('Market movers error:', error.message);
        document.getElementById('topGainers').innerHTML = '<p class="text-muted">Loading market data... Click Refresh to try again.</p>';
        document.getElementById('topLosers').innerHTML = '<p class="text-muted">Loading market data... Click Refresh to try again.</p>';
    }
}

function displayRealtimeMovers(containerId, stocks) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!stocks || stocks.length === 0) {
        container.innerHTML = '<p class="text-muted">Loading market data...</p>';
        return;
    }

    container.innerHTML = stocks.map(stock => `
        <div class="mover-item" onclick="openQuickTrade('${stock.display_symbol || stock.symbol}', ${stock.current_price || 0})">
            <div class="mover-info">
                <strong>${stock.display_symbol || stock.symbol}</strong>
                <span class="text-muted">${truncateName(stock.name || '')}</span>
            </div>
            <div class="mover-price">
                <strong>${formatCurrency(stock.current_price || 0)}</strong>
                <span class="stat-change ${(stock.change_percent || 0) >= 0 ? 'positive' : 'negative'}">
                    ${(stock.change_percent || 0) >= 0 ? '+' : ''}${(stock.change_percent || 0).toFixed(2)}%
                </span>
            </div>
        </div>
    `).join('');
}

function truncateName(name, maxLength = 25) {
    return name.length > maxLength ? name.substring(0, maxLength) + '...' : name;
}

async function loadAIInsights() {
    const container = document.getElementById('aiInsights');
    if (!container) return;

    container.innerHTML = '<div class="loader"></div>';

    try {
        const insights = await apiCall('/ai/market-overview');

        if (insights && insights.status === 'success') {
            container.innerHTML = `<div class="ai-content">${formatAIResponse(insights.overview || '')}</div>`;
        } else {
            container.innerHTML = '<p class="text-muted">AI assistant is currently unavailable. Configure your Gemini API key to enable AI features.</p>';
        }
    } catch (error) {
        container.innerHTML = '<p class="text-muted">Unable to load AI insights. Please try again later.</p>';
    }
}

function formatAIResponse(text) {
    if (!text) return '';
    return text
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/\n\n/g, '</p><p>')
        .replace(/\n/g, '<br>');
}

// ============== Markets Page ==============

async function loadStocks(filters = {}) {
    const tbody = document.getElementById('stocksTableBody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="8" class="text-center"><div class="loader"></div></td></tr>';

    try {
        // Use real-time API to get all stocks
        const data = await apiCall('/realtime/all-stocks');

        if (data.stocks && data.stocks.length > 0) {
            displayRealtimeStocksTable(data.stocks, filters);
        } else {
            tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">Loading stock data... This may take a moment.</td></tr>';
        }
    } catch (error) {
        console.log('Failed to load stocks:', error.message);
        tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">Unable to load stocks. Please try again.</td></tr>';
    }
}

function displayRealtimeStocksTable(stocks, filters = {}) {
    const tbody = document.getElementById('stocksTableBody');
    if (!tbody) return;

    // Apply filters
    let filteredStocks = stocks;

    if (filters.sector) {
        filteredStocks = filteredStocks.filter(s =>
            (s.sector || '').toLowerCase().includes(filters.sector.toLowerCase())
        );
    }

    if (filters.search) {
        const search = filters.search.toLowerCase();
        filteredStocks = filteredStocks.filter(s =>
            (s.symbol || '').toLowerCase().includes(search) ||
            (s.name || '').toLowerCase().includes(search)
        );
    }

    if (!filteredStocks || filteredStocks.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">No stocks found matching your criteria</td></tr>';
        return;
    }

    tbody.innerHTML = filteredStocks.map(stock => `
        <tr>
            <td><strong>${stock.display_symbol || stock.symbol}</strong></td>
            <td>${truncateName(stock.name || '', 30)}</td>
            <td>${formatCurrency(stock.current_price || 0)}</td>
            <td class="${(stock.change_value || 0) >= 0 ? 'text-success' : 'text-danger'}">
                ${stock.change_value >= 0 ? '+' : ''}${formatCurrency(stock.change_value || 0)}
            </td>
            <td>
                <span class="stat-change ${(stock.change_percent || 0) >= 0 ? 'positive' : 'negative'}">
                    ${(stock.change_percent || 0) >= 0 ? '+' : ''}${(stock.change_percent || 0).toFixed(2)}%
                </span>
            </td>
            <td>${formatMarketCap(stock.market_cap)}</td>
            <td>${stock.sector || 'N/A'}</td>
            <td>
                <button class="btn btn-sm btn-primary" onclick="openQuickTrade('${stock.display_symbol || stock.symbol}', ${stock.current_price || 0})">
                    Trade
                </button>
            </td>
        </tr>
    `).join('');
}

// ============== Stock Search ==============

async function searchStocks(query) {
    if (!query || query.length < 1) {
        hideSearchResults();
        return;
    }

    try {
        const data = await apiCall(`/realtime/search?query=${encodeURIComponent(query)}`);
        displaySearchResults(data.stocks || []);
    } catch (error) {
        console.log('Search error:', error.message);
        hideSearchResults();
    }
}

function displaySearchResults(stocks) {
    let resultsContainer = document.getElementById('stockSearchResults');

    if (!resultsContainer) {
        const searchBox = document.querySelector('.search-box');
        if (!searchBox) return;

        resultsContainer = document.createElement('div');
        resultsContainer.id = 'stockSearchResults';
        resultsContainer.className = 'search-results';
        searchBox.appendChild(resultsContainer);
    }

    if (!stocks || stocks.length === 0) {
        resultsContainer.innerHTML = '<div class="search-result-item"><span class="text-muted">No stocks found. Try a different search.</span></div>';
        resultsContainer.style.display = 'block';
        return;
    }

    resultsContainer.innerHTML = stocks.map(stock => `
        <div class="search-result-item" onclick="selectSearchResult('${stock.display_symbol || stock.symbol}', '${escapeHtml(stock.name)}', ${stock.current_price || 0})">
            <div class="search-result-info">
                <span class="search-result-symbol">${stock.display_symbol || stock.symbol}</span>
                <span class="search-result-name">${truncateName(stock.name || '', 40)}</span>
            </div>
            <div class="search-result-price">
                <strong>${formatCurrency(stock.current_price || 0)}</strong>
                <span class="stat-change ${(stock.change_percent || 0) >= 0 ? 'positive' : 'negative'}">
                    ${(stock.change_percent || 0) >= 0 ? '+' : ''}${(stock.change_percent || 0).toFixed(2)}%
                </span>
            </div>
        </div>
    `).join('');

    resultsContainer.style.display = 'block';
}

function hideSearchResults() {
    const resultsContainer = document.getElementById('stockSearchResults');
    if (resultsContainer) {
        resultsContainer.style.display = 'none';
    }
}

function selectSearchResult(symbol, name, price) {
    hideSearchResults();
    openQuickTrade(symbol, price);
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML.replace(/'/g, "\\'");
}

// ============== Quick Trade ==============

async function openQuickTrade(symbol, price) {
    try {
        // Prepare the stock for trading (ensures it's in the database)
        const prepareData = await apiCall(`/realtime/prepare-trade/${encodeURIComponent(symbol)}`, {
            method: 'POST'
        });

        if (prepareData.stock_id) {
            selectedStock = {
                id: prepareData.stock_id,
                symbol: prepareData.symbol,
                name: prepareData.name,
                price: prepareData.current_price || price
            };

            // Open trade modal with this stock
            document.getElementById('tradeStockSearch').value = `${prepareData.symbol} - ${prepareData.name}`;
            document.getElementById('tradeStockId').value = prepareData.stock_id;
            document.getElementById('tradePrice').value = prepareData.current_price || price;
            document.getElementById('tradeQuantity').value = '';
            document.getElementById('tradeModalTitle').textContent = `Trade ${prepareData.symbol.replace('.NS', '').replace('.BO', '')}`;
            document.getElementById('tradeModal').classList.add('active');
            updateTradeSummary();
        }
    } catch (error) {
        showNotification('Unable to load stock data: ' + error.message, 'error');
    }
}

// ============== Portfolio Page ==============

async function loadPortfolio() {
    try {
        const portfolio = await apiCall('/trading/portfolio');

        document.getElementById('portfolioTotalValue').textContent = formatCurrency(portfolio.total_portfolio_value || 0);
        document.getElementById('portfolioInvested').textContent = formatCurrency(portfolio.invested_value || 0);
        document.getElementById('portfolioCurrent').textContent = formatCurrency(portfolio.current_value || 0);
        document.getElementById('portfolioUnrealizedPnL').textContent = formatCurrency(portfolio.pnl?.total_pnl || 0);

        displayHoldings(portfolio.holdings || []);
        await loadTransactions();
    } catch (error) {
        console.log('Failed to load portfolio:', error.message);
    }
}

function displayHoldings(holdings) {
    const tbody = document.getElementById('holdingsTableBody');
    if (!tbody) return;

    if (!holdings || holdings.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-center text-muted">No holdings yet. Search for stocks and start trading!</td></tr>';
        return;
    }

    tbody.innerHTML = holdings.map(holding => `
        <tr>
            <td><strong>${(holding.stock?.symbol || '').replace('.NS', '').replace('.BO', '')}</strong></td>
            <td>${holding.quantity || 0}</td>
            <td>${formatCurrency(holding.average_buy_price || 0)}</td>
            <td>${formatCurrency(holding.current_price || 0)}</td>
            <td>${formatCurrency(holding.invested_value || 0)}</td>
            <td>${formatCurrency(holding.current_value || 0)}</td>
            <td class="${(holding.unrealized_pnl || 0) >= 0 ? 'text-success' : 'text-danger'}">
                ${formatCurrency(holding.unrealized_pnl || 0)}
            </td>
            <td>
                <span class="stat-change ${(holding.unrealized_pnl_percent || 0) >= 0 ? 'positive' : 'negative'}">
                    ${(holding.unrealized_pnl_percent || 0) >= 0 ? '+' : ''}${(holding.unrealized_pnl_percent || 0).toFixed(2)}%
                </span>
            </td>
            <td>
                <button class="btn btn-sm btn-danger" onclick="openSellModal(${holding.stock_id}, '${holding.stock?.symbol}', ${holding.current_price}, ${holding.quantity})">
                    Sell
                </button>
            </td>
        </tr>
    `).join('');
}

async function loadTransactions() {
    try {
        const data = await apiCall('/trading/transactions?limit=50');
        displayTransactions(data.transactions || []);
    } catch (error) {
        console.log('Failed to load transactions:', error.message);
    }
}

function displayTransactions(transactions) {
    const tbody = document.getElementById('transactionsTableBody');
    if (!tbody) return;

    if (!transactions || transactions.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">No transactions yet</td></tr>';
        return;
    }

    tbody.innerHTML = transactions.map(txn => `
        <tr>
            <td>${new Date(txn.created_at).toLocaleString()}</td>
            <td>
                <span class="badge ${txn.transaction_type === 'BUY' ? 'badge-success' : 'badge-danger'}">
                    ${txn.transaction_type || ''}
                </span>
            </td>
            <td><strong>${(txn.stock?.symbol || '').replace('.NS', '').replace('.BO', '')}</strong></td>
            <td>${txn.quantity || 0}</td>
            <td>${formatCurrency(txn.price || 0)}</td>
            <td>${formatCurrency(txn.total_value || 0)}</td>
            <td>${formatCurrency(txn.transaction_fee || 0)}</td>
            <td class="${(txn.realized_pnl || 0) >= 0 ? 'text-success' : 'text-danger'}">
                ${txn.realized_pnl ? formatCurrency(txn.realized_pnl) : '-'}
            </td>
        </tr>
    `).join('');
}

// ============== Trading ==============

function openTradeModal(stockId, symbol, price) {
    document.getElementById('tradeStockSearch').value = symbol || '';
    document.getElementById('tradeStockId').value = stockId || '';
    document.getElementById('tradePrice').value = price || '';
    document.getElementById('tradeQuantity').value = '';
    document.getElementById('tradeModal').classList.add('active');
    updateTradeSummary();
}

function openSellModal(stockId, symbol, price, maxQty) {
    document.getElementById('tradeStockSearch').value = symbol || '';
    document.getElementById('tradeStockId').value = stockId || '';
    document.getElementById('tradePrice').value = price || '';
    document.getElementById('tradeQuantity').value = '';
    document.getElementById('tradeModalTitle').textContent = `Sell ${(symbol || '').replace('.NS', '').replace('.BO', '')}`;
    document.getElementById('tradeModal').classList.add('active');

    // Select sell action
    document.querySelectorAll('[data-action]').forEach(b => b.classList.remove('active'));
    document.querySelector('[data-action="sell"]')?.classList.add('active');

    updateTradeSummary();
}

function updateTradeSummary() {
    const qty = parseFloat(document.getElementById('tradeQuantity')?.value) || 0;
    const price = parseFloat(document.getElementById('tradePrice')?.value) || 0;
    const total = qty * price;
    const fee = total * 0.0005;
    const net = total + fee;

    document.getElementById('tradeTotalValue').textContent = formatCurrency(total);
    document.getElementById('tradeFee').textContent = formatCurrency(fee);
    document.getElementById('tradeNetAmount').textContent = formatCurrency(net);
}

async function executeTrade(action, stockId, quantity, price) {
    try {
        const endpoint = action === 'buy' ? '/trading/buy' : '/trading/sell';

        await apiCall(endpoint, {
            method: 'POST',
            body: JSON.stringify({
                stock_id: parseInt(stockId),
                quantity: parseInt(quantity),
                price: parseFloat(price)
            })
        });

        showNotification(`${action.toUpperCase()} order executed successfully!`, 'success');
        closeTradeModal();

        // Refresh data
        await loadDashboard();
        if (document.getElementById('page-portfolio')?.classList.contains('active')) {
            await loadPortfolio();
        }
    } catch (error) {
        showNotification(`Trade failed: ${error.message}`, 'error');
    }
}

// ============== Trade Modal Stock Search ==============

async function searchTradeStocks(query) {
    if (!query || query.length < 1) {
        hideTradeSearchResults();
        return;
    }

    try {
        const data = await apiCall(`/realtime/search?query=${encodeURIComponent(query)}`);
        displayTradeSearchResults(data.stocks || []);
    } catch (error) {
        console.log('Trade search error:', error.message);
    }
}

function displayTradeSearchResults(stocks) {
    let resultsContainer = document.getElementById('tradeSearchResults');

    if (!resultsContainer) {
        const formGroup = document.getElementById('tradeStockSearch')?.parentElement;
        if (!formGroup) return;

        formGroup.style.position = 'relative';
        resultsContainer = document.createElement('div');
        resultsContainer.id = 'tradeSearchResults';
        resultsContainer.className = 'search-results';
        formGroup.appendChild(resultsContainer);
    }

    if (!stocks || stocks.length === 0) {
        resultsContainer.innerHTML = '<div class="search-result-item"><span class="text-muted">No stocks found</span></div>';
        resultsContainer.style.display = 'block';
        return;
    }

    resultsContainer.innerHTML = stocks.map(stock => `
        <div class="search-result-item" onclick="selectTradeStock('${stock.display_symbol || stock.symbol}', '${escapeHtml(stock.name || '')}', ${stock.current_price || 0})">
            <div class="search-result-info">
                <span class="search-result-symbol">${stock.display_symbol || stock.symbol}</span>
                <span class="search-result-name">${truncateName(stock.name || '', 30)}</span>
            </div>
            <div class="search-result-price">
                <strong>${formatCurrency(stock.current_price || 0)}</strong>
            </div>
        </div>
    `).join('');

    resultsContainer.style.display = 'block';
}

function hideTradeSearchResults() {
    const resultsContainer = document.getElementById('tradeSearchResults');
    if (resultsContainer) {
        resultsContainer.style.display = 'none';
    }
}

async function selectTradeStock(symbol, name, price) {
    hideTradeSearchResults();

    try {
        // Prepare the stock for trading
        const prepareData = await apiCall(`/realtime/prepare-trade/${encodeURIComponent(symbol)}`, {
            method: 'POST'
        });

        if (prepareData.stock_id) {
            document.getElementById('tradeStockSearch').value = `${symbol} - ${name}`;
            document.getElementById('tradeStockId').value = prepareData.stock_id;
            document.getElementById('tradePrice').value = prepareData.current_price || price;
            document.getElementById('tradeModalTitle').textContent = `Trade ${symbol.replace('.NS', '').replace('.BO', '')}`;
            updateTradeSummary();
        }
    } catch (error) {
        showNotification('Unable to prepare stock for trading: ' + error.message, 'error');
    }
}

// ============== AI Assistant ==============

async function sendMessage() {
    const input = document.getElementById('chatInput');
    if (!input) return;

    const message = input.value.trim();
    if (!message) return;

    addChatMessage(message, 'user');
    input.value = '';

    const loadingId = addChatMessage('Thinking...', 'ai', true);

    try {
        const response = await apiCall('/ai/chat', {
            method: 'POST',
            body: JSON.stringify({ message })
        });

        document.getElementById(loadingId)?.remove();
        addChatMessage(response.response || 'No response received', 'ai');
    } catch (error) {
        document.getElementById(loadingId)?.remove();
        addChatMessage('Sorry, I encountered an error. Please try again.', 'ai');
    }
}

function addChatMessage(content, sender, isLoading = false) {
    const container = document.getElementById('chatContainer');
    if (!container) return null;

    const messageId = `msg-${Date.now()}`;

    const messageDiv = document.createElement('div');
    messageDiv.id = messageId;
    messageDiv.className = `chat-message ${sender}-message`;

    messageDiv.innerHTML = `
        <div class="message-avatar">
            <i class="fas fa-${sender === 'user' ? 'user' : 'robot'}"></i>
        </div>
        <div class="message-content">
            ${isLoading ? '<div class="loader"></div>' : `<p>${formatAIResponse(content)}</p>`}
        </div>
    `;

    container.appendChild(messageDiv);
    container.scrollTop = container.scrollHeight;

    return messageId;
}

// ============== UI Utilities ==============

function formatCurrency(value) {
    const num = parseFloat(value) || 0;
    return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatMarketCap(value) {
    if (!value) return 'N/A';

    const crores = value / 10000000;
    if (crores >= 100000) {
        return `₹${(crores / 100000).toFixed(2)}L Cr`;
    }
    if (crores >= 1000) {
        return `₹${(crores / 1000).toFixed(2)}K Cr`;
    }
    return `₹${crores.toFixed(2)} Cr`;
}

function showNotification(message, type = 'info') {
    let container = document.querySelector('.toast-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    let icon = 'info-circle';
    if (type === 'success') icon = 'check-circle';
    if (type === 'error') icon = 'exclamation-circle';

    toast.innerHTML = `
        <i class="fas fa-${icon}"></i>
        <div class="toast-message">${message}</div>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.remove();
    }, 4500);
}

function navigateToPage(pageName) {
    document.querySelectorAll('.page').forEach(page => {
        page.classList.remove('active');
    });

    const targetPage = document.getElementById(`page-${pageName}`);
    if (targetPage) targetPage.classList.add('active');

    document.querySelectorAll('.nav-link').forEach(link => {
        link.classList.remove('active');
    });
    document.querySelector(`[data-page="${pageName}"]`)?.classList.add('active');

    switch (pageName) {
        case 'markets':
            loadStocks();
            break;
        case 'portfolio':
            loadPortfolio();
            break;
        case 'dashboard':
            loadDashboard();
            break;
    }
}

function hideLoginModal() {
    document.getElementById('loginModal')?.classList.remove('active');
}

function showLoginModal() {
    document.getElementById('loginModal')?.classList.add('active');
}

function closeTradeModal() {
    document.getElementById('tradeModal')?.classList.remove('active');
    selectedStock = null;
}

function showTradeModal() {
    document.getElementById('tradeModal')?.classList.add('active');
}

function switchAuthTab(tab) {
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
    document.querySelector(`[data-tab="${tab}"]`)?.classList.add('active');

    const loginForm = document.getElementById('loginForm');
    const registerForm = document.getElementById('registerForm');

    if (loginForm) loginForm.style.display = tab === 'login' ? 'block' : 'none';
    if (registerForm) registerForm.style.display = tab === 'register' ? 'block' : 'none';
}

// ============== Initialization ==============

document.addEventListener('DOMContentLoaded', () => {
    // Check if user is logged in
    if (authToken) {
        hideLoginModal();
        loadUserProfile().catch(e => console.log('Profile error:', e));
        loadDashboard().catch(e => console.log('Dashboard error:', e));
    } else {
        showLoginModal();
    }

    // Navigation
    document.querySelectorAll('.nav-link').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            if (link.dataset.page) navigateToPage(link.dataset.page);
        });
    });

    // Auth forms
    const loginForm = document.getElementById('loginForm');
    if (loginForm) {
        loginForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const email = document.getElementById('loginEmail')?.value;
            const password = document.getElementById('loginPassword')?.value;
            if (email && password) login(email, password);
        });
    }

    const registerForm = document.getElementById('registerForm');
    if (registerForm) {
        registerForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const email = document.getElementById('registerEmail')?.value;
            const username = document.getElementById('registerUsername')?.value;
            const password = document.getElementById('registerPassword')?.value;
            const fullName = document.getElementById('registerFullName')?.value;
            if (email && username && password) register(email, username, password, fullName);
        });
    }

    // Trade form
    const tradeForm = document.getElementById('tradeForm');
    if (tradeForm) {
        tradeForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const stockId = document.getElementById('tradeStockId')?.value;
            const qty = document.getElementById('tradeQuantity')?.value;
            const price = document.getElementById('tradePrice')?.value;
            const action = document.querySelector('[data-action].btn.active')?.dataset.action || 'buy';
            if (stockId && qty && price) executeTrade(action, stockId, qty, price);
        });

        document.getElementById('tradeQuantity')?.addEventListener('input', updateTradeSummary);
        document.getElementById('tradePrice')?.addEventListener('input', updateTradeSummary);
    }

    // Trade stock search
    const tradeStockSearch = document.getElementById('tradeStockSearch');
    if (tradeStockSearch) {
        tradeStockSearch.addEventListener('input', (e) => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                searchTradeStocks(e.target.value);
            }, 300);
        });

        tradeStockSearch.addEventListener('focus', () => {
            if (tradeStockSearch.value.length > 0) {
                searchTradeStocks(tradeStockSearch.value);
            }
        });
    }

    // Markets page stock search
    const stockSearch = document.getElementById('stockSearch');
    if (stockSearch) {
        stockSearch.addEventListener('input', (e) => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                if (e.target.value.length >= 1) {
                    searchStocks(e.target.value);
                } else {
                    hideSearchResults();
                    loadStocks();
                }
            }, 300);
        });
    }

    // Trade action buttons
    document.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('[data-action]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        });
    });

    // Auth tabs
    document.querySelectorAll('.auth-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            if (tab.dataset.tab) switchAuthTab(tab.dataset.tab);
        });
    });

    // Logout
    document.getElementById('logoutBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        logout();
    });

    // Chat input
    document.getElementById('chatInput')?.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') sendMessage();
    });

    // Refresh button
    document.getElementById('refreshDataBtn')?.addEventListener('click', () => {
        loadDashboard();
        showNotification('Refreshing market data...', 'info');
    });

    // User dropdown
    document.getElementById('userMenuBtn')?.addEventListener('click', () => {
        document.getElementById('userDropdown')?.classList.toggle('active');
    });

    // Close dropdowns on outside click
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.user-menu')) {
            document.getElementById('userDropdown')?.classList.remove('active');
        }
        if (!e.target.closest('.search-box') && !e.target.closest('.search-results')) {
            hideSearchResults();
        }
        if (!e.target.closest('.form-group') && !e.target.closest('#tradeSearchResults')) {
            hideTradeSearchResults();
        }
    });

    initIndicesWebSocket();
});

function initIndicesWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/realtime/indices/ws`;
    
    const ws = new WebSocket(wsUrl);
    
    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        
        let prefix = "";
        const indexName = data.index.toUpperCase();
         if (indexName === "NIFTY" || indexName.includes("NIFTY 50")) {
            prefix = "idx-nifty50";
        } else if (indexName.includes("NIFTY BANK") || indexName.includes("BANKNIFTY")) {
            prefix = "idx-banknifty";
        } else if (indexName.includes("SENSEX")) {
            prefix = "idx-sensex";
        }
        
        if (prefix) {
            const priceEl = document.getElementById(`${prefix}-price`);
            const changeEl = document.getElementById(`${prefix}-change`);
            
            if (priceEl && changeEl) {
                priceEl.textContent = data.price.toLocaleString('en-IN', { minimumFractionDigits: 2 });
                
                const sign = data.change >= 0 ? "+" : "";
                const cssClass = data.change >= 0 ? "text-success" : "text-danger";
                
                changeEl.textContent = `${sign}${data.change} (${sign}${data.change_percent}%)`;
                changeEl.className = `index-change ${cssClass}`;
            }
        }
    };
    
    ws.onclose = () => {
        setTimeout(initIndicesWebSocket, 3000); 
    };
}

// ============== Global Functions ==============

function viewStockDetails(stockId) {
    console.log('View stock details:', stockId);
    showNotification('Stock details feature coming soon', 'info');
}

function applyFilters() {
    const search = document.getElementById('stockSearch')?.value || '';
    const sector = document.getElementById('sectorFilter')?.value || '';
    loadStocks({ search, sector });
}

function viewAllMovers(type) {
    navigateToPage('markets');
}

function refreshAIInsights() {
    loadAIInsights();
}
