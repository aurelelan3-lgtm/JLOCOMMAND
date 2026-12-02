// ==========================================
// NETTARA - WEALTH MANAGEMENT SYSTEM
// ==========================================

// DEMONSTRATION EXCHANGE RATES — NOT LIVE
const exchangeRates = {
    KES: 1,
    USD: 130,
    EUR: 140,
    GBP: 165
};

const DEMO_FINANCES = {
    cash: 300000,
    property: 1200000,
    vehicles: 1000000,
    investments: 800000,
    liabilities: 450000
};

const LOCAL_API_ENABLED =
    location.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(location.hostname) &&
    location.port === "8000";
const SYNCED_STATE_KEYS = [
    "nettara_records",
    "nettara_history",
    "nettara_net_worth_goal",
    "nettara_budget_data",
    "nettara_currency",
    "nettara_dashboard_view"
];
let stateSyncQueue = Promise.resolve();

let records = loadData("nettara_records", []);
let selectedCurrency = localStorage.getItem("nettara_currency") || "KES";
let wealthHistory = loadData("nettara_history", []);
let netWorthGoal = loadData("nettara_net_worth_goal", null);

let budgetData = loadData("nettara_budget_data", {
    categories: [
        { id: "housing", name: "Housing", limit: 0 },
        { id: "food", name: "Food", limit: 0 },
        { id: "transport", name: "Transport", limit: 0 },
        { id: "utilities", name: "Utilities", limit: 0 },
        { id: "shopping", name: "Shopping", limit: 0 },
        { id: "education", name: "Education", limit: 0 },
        { id: "entertainment", name: "Entertainment", limit: 0 },
        { id: "other", name: "Other", limit: 0 }
    ],
    transactions: [],
    goals: []
});

// ==========================================
// GENERAL HELPERS
// ==========================================

function loadData(key, fallback) {
    try {
        const saved = localStorage.getItem(key);
        return saved ? JSON.parse(saved) : fallback;
    } catch {
        return fallback;
    }
}

function saveData(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
    queueStateSync(key);
}

function removeData(key) {
    localStorage.removeItem(key);
    queueStateSync(key);
}

function setStorageStatus(message, isError = false) {
    const status = getElement("storage-status");
    if (!status) return;

    status.textContent = message;
    status.classList.toggle("storage-status-error", isError);
}

function setupPwaInstall() {
    const button = getElement("install-app");
    const help = getElement("install-help");
    if (!button || !help) return;

    const alreadyInstalled =
        window.matchMedia("(display-mode: standalone)").matches ||
        navigator.standalone === true;
    if (alreadyInstalled) return;

    const isIOS =
        /iphone|ipad|ipod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

    if (isIOS) {
        button.textContent = "How to install";
        button.hidden = false;
        button.addEventListener("click", () => {
            help.textContent = "In Safari, tap Share, then choose Add to Home Screen.";
            help.hidden = false;
        });
        return;
    }

    const isAndroid = /android/i.test(navigator.userAgent);
    if (isAndroid) {
        button.textContent = "Install app";
        button.hidden = false;
    }

    let installPrompt = null;
    window.addEventListener("beforeinstallprompt", event => {
        event.preventDefault();
        installPrompt = event;
        button.hidden = false;
    });

    button.addEventListener("click", async () => {
        if (!installPrompt) {
            help.textContent = "Open your browser menu and choose Install app or Add to Home screen.";
            help.hidden = false;
            return;
        }

        try {
            await installPrompt.prompt();
            const result = await installPrompt.userChoice;
            if (result.outcome === "accepted") {
                help.textContent = "NETTARA was added to your home screen.";
                help.hidden = false;
            }
        } catch (error) {
            help.textContent = "Installation could not be started. Use your browser menu to install.";
            help.hidden = false;
            console.error("NETTARA installation prompt failed:", error);
        } finally {
            installPrompt = null;
            button.hidden = true;
        }
    });

    window.addEventListener("appinstalled", () => {
        button.hidden = true;
        help.hidden = true;
    });
}

async function persistStateKey(key, revision) {
    const saved = localStorage.getItem(key);
    const request = {
        method: saved === null ? "DELETE" : "PUT",
        headers: { "Content-Type": "application/json" }
    };
    if (saved !== null) {
        request.body = JSON.stringify({ value: JSON.parse(saved) });
    }

    const response = await fetch(`/api/state/${encodeURIComponent(key)}`, request);

    if (!response.ok) {
        throw new Error(`Local database returned HTTP ${response.status}.`);
    }

    const marker = `nettara_pending_${key}`;
    if (localStorage.getItem(marker) === revision) {
        localStorage.removeItem(marker);
    }
}

function queueStateSync(key) {
    if (!LOCAL_API_ENABLED) return;

    const marker = `nettara_pending_${key}`;
    const revision = `${Date.now()}-${Math.random()}`;
    localStorage.setItem(marker, revision);
    stateSyncQueue = stateSyncQueue
        .then(() => persistStateKey(key, revision))
        .then(() => setStorageStatus("Synced with local PostgreSQL."))
        .catch(error => {
            setStorageStatus(
                `Could not sync with PostgreSQL. Your data remains on this device. ${error.message}`,
                true
            );
            console.error("NETTARA local database sync failed:", error);
        });
}

async function loadLocalServerState() {
    const response = await fetch("/api/state");
    if (!response.ok) {
        throw new Error(`Local database returned HTTP ${response.status}.`);
    }

    const serverState = await response.json();
    if (!serverState || Array.isArray(serverState) || typeof serverState !== "object") {
        throw new Error("Local database returned an invalid state document.");
    }

    for (const key of SYNCED_STATE_KEYS) {
        const marker = `nettara_pending_${key}`;
        const revision = localStorage.getItem(marker);
        const localValue = localStorage.getItem(key);

        if (revision) {
            await persistStateKey(key, revision);
        } else if (Object.hasOwn(serverState, key)) {
            localStorage.setItem(key, JSON.stringify(serverState[key]));
        } else if (localValue !== null) {
            let value;
            try {
                value = JSON.parse(localValue);
            } catch (error) {
                if (!["nettara_currency", "nettara_dashboard_view"].includes(key)) {
                    throw new Error(`Saved browser data for ${key} is invalid.`, { cause: error });
                }
                value = localValue;
            }

            localStorage.setItem(key, JSON.stringify(value));
            const migrationRevision = `${Date.now()}-${Math.random()}`;
            localStorage.setItem(marker, migrationRevision);
            await persistStateKey(key, migrationRevision);
        }
    }

    records = loadData("nettara_records", records);
    selectedCurrency = loadData("nettara_currency", selectedCurrency);
    wealthHistory = loadData("nettara_history", wealthHistory);
    netWorthGoal = loadData("nettara_net_worth_goal", netWorthGoal);
    budgetData = loadData("nettara_budget_data", budgetData);
    setStorageStatus("Connected to local PostgreSQL.");
}

function getElement(id) {
    return document.getElementById(id);
}

function setText(id, value) {
    const element = getElement(id);
    if (element) element.textContent = value;
}

function convertCurrency(amount, fromCurrency, toCurrency = selectedCurrency) {
    const fromRate = exchangeRates[fromCurrency] || 1;
    const toRate = exchangeRates[toCurrency] || 1;

    return (Number(amount) || 0) * fromRate / toRate;
}

function formatMoney(amount) {
    try {
        return new Intl.NumberFormat("en-KE", {
            style: "currency",
            currency: selectedCurrency,
            maximumFractionDigits: 0
        }).format(Number(amount) || 0);
    } catch {
        return `${selectedCurrency} ${(Number(amount) || 0).toLocaleString()}`;
    }
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

function saveRecords() {
    saveData("nettara_records", records);
}

function saveBudget() {
    saveData("nettara_budget_data", budgetData);
}

function getMonthKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    return `${year}-${month}`;
}

function getBudgetTransactions(month) {
    return budgetData.transactions.filter(transaction =>
        String(transaction.date || "").slice(0, 7) === month
    );
}

// ==========================================
// FINANCIAL CALCULATIONS
// ==========================================

function calculateTotals() {
    let assets = 0;
    let investments = 0;
    let liabilities = 0;

    records.forEach(record => {
        const amount = convertCurrency(
            record.amount,
            record.currency || "KES"
        );

        if (record.type === "asset") assets += amount;

        if (record.type === "investment") {
            assets += amount;
            investments += amount;
        }

        if (record.type === "liability") liabilities += amount;
    });

    const startingAssets = convertCurrency(
        DEMO_FINANCES.cash +
        DEMO_FINANCES.property +
        DEMO_FINANCES.vehicles,
        "KES"
    );

    const startingInvestments = convertCurrency(
        DEMO_FINANCES.investments,
        "KES"
    );

    const startingLiabilities = convertCurrency(
        DEMO_FINANCES.liabilities,
        "KES"
    );

    const totalAssets = startingAssets + startingInvestments + assets;
    const totalLiabilities = startingLiabilities + liabilities;
    const totalInvestments = startingInvestments + investments;

    return {
        totalAssets,
        totalLiabilities,
        totalInvestments,
        netWorth: totalAssets - totalLiabilities
    };
}

// ==========================================
// DASHBOARD
// ==========================================

function updateDashboard() {
    const totals = calculateTotals();

    setText("net-worth", formatMoney(totals.netWorth));
    setText("total-assets", formatMoney(totals.totalAssets));
    setText("total-liabilities", formatMoney(totals.totalLiabilities));
    setText("total-investments", formatMoney(totals.totalInvestments));

    updateFinancialHealth(totals);
    renderNetWorthGoal(totals.netWorth);
    updateRecentActivity();
    updateDashboardAssetBreakdown();
    updateDashboardPerformance(totals);
}

function updateFinancialHealth(totals) {
    const percentage = totals.totalAssets > 0
        ? totals.netWorth / totals.totalAssets * 100
        : 0;

    let status = "Needs attention";

    if (percentage >= 75) status = "Strong position";
    else if (percentage >= 50) status = "Stable position";
    else if (percentage >= 0) status = "Building position";

    setText("health-status", status);
    setText("health-percentage", `${percentage.toFixed(1)}%`);
    setText("health-assets", formatMoney(totals.totalAssets));
    setText("health-liabilities", formatMoney(totals.totalLiabilities));
    setText("health-net-worth", formatMoney(totals.netWorth));

    const progress = getElement("health-progress");

    if (progress) {
        progress.style.width =
            `${Math.max(0, Math.min(100, percentage))}%`;
    }
}

function updateRecentActivity() {
    const container = getElement("recent-activity");
    if (!container) return;

    container.replaceChildren();

    const recent = [...records].reverse().slice(0, 5);

    if (!recent.length) {
        container.textContent = "No recent activity yet.";
        return;
    }

    recent.forEach(record => {
        const item = document.createElement("div");
        item.className = "activity-item";

        const name = document.createElement("strong");
        name.textContent = record.name;

        const details = document.createElement("span");
        details.textContent =
            `${record.type} • ${formatMoney(convertCurrency(
                record.amount,
                record.currency || "KES"
            ))}`;

        item.append(name, details);
        container.appendChild(item);
    });
}

function createBreakdownItem(name, amount, total) {
    const wrapper = document.createElement("div");
    wrapper.className = "breakdown-item";

    const percentage = total > 0
        ? amount / total * 100
        : 0;

    const heading = document.createElement("div");
    heading.className = "breakdown-heading";

    const label = document.createElement("span");
    label.textContent = name;

    const value = document.createElement("strong");
    value.textContent = formatMoney(amount);

    heading.append(label, value);

    const track = document.createElement("div");
    track.className = "breakdown-track";

    const bar = document.createElement("div");
    bar.className = "breakdown-bar";
    bar.style.width = `${Math.min(100, percentage)}%`;

    track.appendChild(bar);
    wrapper.append(heading, track);

    return wrapper;
}

function updateDashboardAssetBreakdown() {
    const container = getElement("dashboard-asset-breakdown");
    if (!container) return;

    container.replaceChildren();

    const categories = {
        Cash: convertCurrency(DEMO_FINANCES.cash, "KES"),
        Property: convertCurrency(DEMO_FINANCES.property, "KES"),
        Vehicles: convertCurrency(DEMO_FINANCES.vehicles, "KES"),
        "Starting Investments": convertCurrency(DEMO_FINANCES.investments, "KES")
    };

    records.forEach(record => {
        if (!["asset", "investment"].includes(record.type)) return;

        const category = record.type === "investment"
            ? "Added Investments"
            : record.category || "Other Assets";

        categories[category] = (categories[category] || 0) +
            convertCurrency(record.amount, record.currency || "KES");
    });

    const total = Object.values(categories).reduce(
        (sum, value) => sum + value,
        0
    );

    Object.entries(categories).forEach(([name, amount]) => {
        if (amount > 0) {
            container.appendChild(createBreakdownItem(name, amount, total));
        }
    });
}

// ==========================================
// PORTFOLIO
// ==========================================

function updatePortfolio() {
    const investments = records.filter(
        record => record.type === "investment"
    );

    let invested = 0;
    let currentValue = 0;

    investments.forEach(record => {
        const currency = record.currency || "KES";

        invested += convertCurrency(
            record.investmentCost ?? record.amount,
            currency
        );

        currentValue += convertCurrency(record.amount, currency);
    });

    const gain = currentValue - invested;
    const returnPercentage = invested > 0
        ? gain / invested * 100
        : 0;

    setText("portfolio-total", formatMoney(currentValue));
    setText("portfolio-cost", formatMoney(invested));
    setText("portfolio-value", formatMoney(currentValue));
    setText("portfolio-gain", formatMoney(gain));
    setText("portfolio-return", `${returnPercentage.toFixed(2)}%`);

    const body = getElement("portfolio-table");
    if (!body) return;

    body.replaceChildren();

    investments.forEach(record => {
        const currency = record.currency || "KES";
        const cost = convertCurrency(
            record.investmentCost ?? record.amount,
            currency
        );
        const value = convertCurrency(record.amount, currency);

        const row = document.createElement("tr");

        [
            record.name,
            record.category || "Other",
            formatMoney(cost),
            formatMoney(value),
            formatMoney(value - cost)
        ].forEach(text => {
            const cell = document.createElement("td");
            cell.textContent = text;
            row.appendChild(cell);
        });

        body.appendChild(row);
    });
}

// ==========================================
// ASSETS — LEGACY VERSION
// ==========================================

function updateAssetsLegacy() {
    const assets = records.filter(record => record.type === "asset");
    const body = getElement("assets-table");

    if (!body) return;

    body.replaceChildren();

    let total = 0;

    assets.forEach(record => {
        const value = convertCurrency(
            record.amount,
            record.currency || "KES"
        );

        total += value;

        const row = document.createElement("tr");

        [
            record.name,
            record.category || "Other",
            formatMoney(value),
            record.assetDate || "Not provided"
        ].forEach(text => {
            const cell = document.createElement("td");
            cell.textContent = text;
            row.appendChild(cell);
        });

        body.appendChild(row);
    });

    setText("assets-total-value", formatMoney(total));
    setText("assets-count", assets.length);
}

// ==========================================
// LIABILITIES — LEGACY VERSION
// ==========================================

function updateLiabilitiesLegacy() {
    const liabilities = records.filter(
        record => record.type === "liability"
    );

    const body = getElement("liabilities-table");
    if (!body) return;

    body.replaceChildren();

    let total = 0;

    liabilities.forEach(record => {
        const currency = record.currency || "KES";
        const outstanding = convertCurrency(record.amount, currency);
        total += outstanding;

        const row = document.createElement("tr");

        [
            record.name,
            formatMoney(convertCurrency(
                record.originalLiabilityAmount ?? record.amount,
                currency
            )),
            formatMoney(outstanding),
            `${Number(record.interestRate || 0).toFixed(2)}%`,
            formatMoney(convertCurrency(
                record.monthlyRepayment || 0,
                currency
            )),
            record.liabilityDate || "Not provided"
        ].forEach(text => {
            const cell = document.createElement("td");
            cell.textContent = text;
            row.appendChild(cell);
        });

        body.appendChild(row);
    });

    setText("liabilities-total", formatMoney(total));
    setText("liabilities-count", liabilities.length);
}

// ==========================================
// MY RECORDS — LEGACY VERSION
// ==========================================

function renderRecordsLegacy() {
    const container =
        getElement("records-container") ||
        getElement("records-list");

    if (!container) return;

    container.replaceChildren();

    if (!records.length) {
        container.textContent = "No financial records added yet.";
        return;
    }

    records.forEach(record => {
        const item = document.createElement("div");
        item.className = "record-item";

        const details = document.createElement("div");

        const name = document.createElement("strong");
        name.textContent = record.name;

        const description = document.createElement("p");
        description.textContent =
            `${record.type} • ${record.currency || "KES"}`;

        details.append(name, description);

        const amount = document.createElement("strong");
        amount.textContent = formatMoney(convertCurrency(
            record.amount,
            record.currency || "KES"
        ));

        const actions = document.createElement("div");
        actions.className = "record-actions";

        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "edit-button";
        editButton.textContent = "Edit";

        editButton.addEventListener("click", () => {
            editRecord(record.id);
        });

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "delete-button";
        deleteButton.textContent = "Delete";

        deleteButton.addEventListener("click", () => {
            if (!confirm(`Delete "${record.name}"?`)) return;

            records = records.filter(item => item.id !== record.id);
            saveRecords();
            refreshApp();
        });

        actions.append(editButton, deleteButton);
        item.append(details, amount, actions);
        container.appendChild(item);
    });
}

function editRecord(id) {
    const record = records.find(item => item.id === id);
    if (!record) return;

    const newName = prompt("Record name:", record.name);
    if (newName === null) return;

    const newAmount = prompt(
        "Current value or outstanding balance:",
        record.amount
    );

    if (newAmount === null) return;

    const amount = Number(newAmount);

    if (!newName.trim() || !Number.isFinite(amount) || amount <= 0) {
        alert("Please enter a valid name and amount.");
        return;
    }

    record.name = newName.trim();
    record.amount = amount;

    saveRecords();
    refreshApp();
}

// ==========================================
// ADD FINANCIAL RECORD
// ==========================================

function setupRecordForm() {
    const form = getElement("record-form");
    if (!form || form.dataset.ready === "true") return;

    form.dataset.ready = "true";

    form.addEventListener("submit", event => {
        event.preventDefault();

        const type = getElement("record-type")?.value;
        const name = getElement("record-name")?.value.trim();
        const amount = Number(getElement("record-amount")?.value);
        const currency = getElement("record-currency")?.value || "KES";

        const message = getElement("form-message");

        if (!name || !Number.isFinite(amount) || amount <= 0) {
            if (message) message.textContent =
                "Please enter a valid name and amount.";
            return;
        }

        const record = {
            id: crypto.randomUUID(),
            name,
            type,
            amount,
            currency,
            createdAt: new Date().toISOString()
        };

        const category = getElement("record-category");
        if (category) record.category = category.value;

        const cost = getElement("record-cost");
        if (cost && cost.value !== "") {
            record.investmentCost = Number(cost.value);
        }

        const interest = getElement("record-interest");
        if (interest && interest.value !== "") {
            record.interestRate = Number(interest.value);
        }

        const payment = getElement("record-payment");
        if (payment && payment.value !== "") {
            record.monthlyRepayment = Number(payment.value);
        }

        records.push(record);
        saveRecords();

        form.reset();

        if (message) message.textContent =
            "Record added successfully.";

        refreshApp();
    });
}

// ==========================================
// ANALYTICS
// ==========================================

function createDonutChart(container, items) {
    if (!container) return;

    container.replaceChildren();

    const valid = items.filter(item => item.value > 0);
    const total = valid.reduce((sum, item) => sum + item.value, 0);

    if (!total) {
        container.textContent = "No data available yet.";
        return;
    }

    const colors = [
        "#14243D", "#B08D57", "#6687AC",
        "#91A9C4", "#C5D1DF", "#75879C"
    ];

    let angle = 0;

    const segments = valid.map((item, index) => {
        const next = angle + item.value / total * 360;
        const segment =
            `${colors[index % colors.length]} ${angle}deg ${next}deg`;
        angle = next;
        return segment;
    });

    const chart = document.createElement("div");
    chart.className = "donut-chart";
    chart.style.background =
        `conic-gradient(${segments.join(", ")})`;

    const legend = document.createElement("div");
    legend.className = "chart-legend";

    valid.forEach((item, index) => {
        const line = document.createElement("div");
        line.className = "legend-item";

        const dot = document.createElement("span");
        dot.className = "legend-dot";
        dot.style.background = colors[index % colors.length];

        const label = document.createElement("span");
        label.textContent = `${item.name}: ${formatMoney(item.value)}`;

        line.append(dot, label);
        legend.appendChild(line);
    });

    container.append(chart, legend);
}

function updateAnalytics() {
    const totals = calculateTotals();

    setText("analytics-net-worth", formatMoney(totals.netWorth));
    setText("analytics-assets", formatMoney(totals.totalAssets));
    setText("analytics-liabilities", formatMoney(totals.totalLiabilities));

    const allocation = [
        { name: "Cash", value: convertCurrency(DEMO_FINANCES.cash, "KES") },
        { name: "Property", value: convertCurrency(DEMO_FINANCES.property, "KES") },
        { name: "Vehicles", value: convertCurrency(DEMO_FINANCES.vehicles, "KES") },
        { name: "Starting Investments", value: convertCurrency(DEMO_FINANCES.investments, "KES") }
    ];

    records.forEach(record => {
        if (!["asset", "investment"].includes(record.type)) return;

        allocation.push({
            name: record.name,
            value: convertCurrency(record.amount, record.currency || "KES")
        });
    });

    createDonutChart(getElement("analytics-donut"), allocation);

    const breakdown = getElement("analytics-breakdown");
    if (breakdown) {
        breakdown.replaceChildren();

        allocation.forEach(item => {
            breakdown.appendChild(
                createBreakdownItem(item.name, item.value, totals.totalAssets)
            );
        });
    }

    const comparison = getElement("analytics-comparison");
    if (comparison) {
        comparison.replaceChildren();

        comparison.append(
            createBreakdownItem(
                "Assets",
                totals.totalAssets,
                Math.max(totals.totalAssets, totals.totalLiabilities, 1)
            ),
            createBreakdownItem(
                "Liabilities",
                totals.totalLiabilities,
                Math.max(totals.totalAssets, totals.totalLiabilities, 1)
            )
        );
    }

    const insights = getElement("analytics-insights");
    if (insights) {
        insights.replaceChildren();

        [
            `Your net worth is ${formatMoney(totals.netWorth)}.`,
            `Your assets total ${formatMoney(totals.totalAssets)}.`,
            `Your liabilities total ${formatMoney(totals.totalLiabilities)}.`
        ].forEach(message => {
            const paragraph = document.createElement("p");
            paragraph.textContent = message;
            insights.appendChild(paragraph);
        });
    }

    updateWealthHistory(totals.netWorth);
}

// ==========================================
// BUDGET PLANNER — HELPERS
// ==========================================

function getSelectedBudgetMonth() {
    return getElement("budget-month")?.value || getMonthKey();
}

function budgetAmount(item) {
    return convertCurrency(
        item.amount,
        item.currency || "KES"
    );
}

function getMonthlyBudgetSummary(month) {
    const transactions = getBudgetTransactions(month);

    const income = transactions
        .filter(item => item.type === "income")
        .reduce((sum, item) => sum + budgetAmount(item), 0);

    const expenses = transactions
        .filter(item => item.type === "expense")
        .reduce((sum, item) => sum + budgetAmount(item), 0);

    const savings = budgetData.goals.reduce(
        (sum, goal) => sum + convertCurrency(
            goal.saved || 0,
            goal.currency || "KES"
        ),
        0
    );

    return {
        income,
        expenses,
        balance: income - expenses,
        savings
    };
}

// ==========================================
// BUDGET CHART HELPERS
// ==========================================

function showBudgetEmpty(container, message) {
    if (!container) return;

    container.replaceChildren();

    const paragraph = document.createElement("p");
    paragraph.className = "chart-empty-message";
    paragraph.textContent = message;

    container.appendChild(paragraph);
}

function createBudgetSvg(width, height) {
    const svg = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "svg"
    );

    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    svg.setAttribute("role", "img");

    return svg;
}

function addSvgElement(svg, name, attributes = {}) {
    const element = document.createElementNS(
        "http://www.w3.org/2000/svg",
        name
    );

    Object.entries(attributes).forEach(([key, value]) => {
        element.setAttribute(key, value);
    });

    svg.appendChild(element);
    return element;
}

// ==========================================
// INCOME VS EXPENSES CHART
// ==========================================

function renderIncomeExpenseChart(summary) {
    const container = getElement("budget-income-expense-chart");
    if (!container) return;

    container.replaceChildren();

    if (summary.income === 0 && summary.expenses === 0) {
        showBudgetEmpty(
            container,
            "Record income and expenses to see your monthly comparison."
        );
        return;
    }

    const width = 520;
    const height = 260;
    const chart = createBudgetSvg(width, height);

    const maximum = Math.max(
        summary.income,
        summary.expenses,
        1
    );

    const baseline = 205;
    const maxBarHeight = 155;
    const barWidth = 100;

    const bars = [
        {
            label: "Income",
            value: summary.income,
            x: 115,
            color: "#B08D57"
        },
        {
            label: "Expenses",
            value: summary.expenses,
            x: 305,
            color: "#6687AC"
        }
    ];

    bars.forEach(item => {
        const barHeight = item.value / maximum * maxBarHeight;
        const y = baseline - barHeight;

        addSvgElement(chart, "rect", {
            x: item.x,
            y,
            width: barWidth,
            height: Math.max(barHeight, 2),
            rx: 9,
            fill: item.color
        });

        const amount = addSvgElement(chart, "text", {
            x: item.x + barWidth / 2,
            y: Math.max(y - 12, 15),
            "text-anchor": "middle",
            fill: "#17243A",
            "font-size": "13",
            "font-weight": "600"
        });

        amount.textContent = formatMoney(item.value);

        const label = addSvgElement(chart, "text", {
            x: item.x + barWidth / 2,
            y: 232,
            "text-anchor": "middle",
            fill: "#64748B",
            "font-size": "14"
        });

        label.textContent = item.label;
    });

    addSvgElement(chart, "line", {
        x1: 55,
        y1: baseline,
        x2: 465,
        y2: baseline,
        stroke: "#DCE5EF",
        "stroke-width": 2
    });

    container.appendChild(chart);
}

// ==========================================
// SPENDING BREAKDOWN DOUGHNUT CHART
// ==========================================

function renderBudgetSpendingChart(month) {
    const container = getElement("budget-spending-chart");
    if (!container) return;

    container.replaceChildren();

    const expenses = getBudgetTransactions(month)
        .filter(item => item.type === "expense");

    const categoryTotals = {};

    expenses.forEach(transaction => {
        const category = budgetData.categories.find(
            item => item.id === transaction.category
        );

        const name = category?.name || "Other";

        categoryTotals[name] =
            (categoryTotals[name] || 0) + budgetAmount(transaction);
    });

    const items = Object.entries(categoryTotals)
        .map(([name, value]) => ({ name, value }))
        .filter(item => item.value > 0)
        .sort((a, b) => b.value - a.value);

    const total = items.reduce(
        (sum, item) => sum + item.value,
        0
    );

    if (!total) {
        showBudgetEmpty(
            container,
            "Your spending breakdown will appear here once you record expenses."
        );
        return;
    }

    const colors = [
        "#14243D",
        "#B08D57",
        "#6687AC",
        "#91A9C4",
        "#75879C",
        "#C5D1DF",
        "#A68A64",
        "#52677F"
    ];

    const chartWrapper = document.createElement("div");
    chartWrapper.className = "budget-donut-wrapper";

    const chart = createBudgetSvg(240, 240);

    const centerX = 120;
    const centerY = 120;
    const radius = 78;
    const circumference = 2 * Math.PI * radius;

    let offset = 0;

    items.forEach((item, index) => {
        const portion = item.value / total * circumference;

        addSvgElement(chart, "circle", {
            cx: centerX,
            cy: centerY,
            r: radius,
            fill: "none",
            stroke: colors[index % colors.length],
            "stroke-width": 25,
            "stroke-dasharray": `${portion} ${circumference - portion}`,
            "stroke-dashoffset": -offset,
            transform: "rotate(-90 120 120)"
        });

        offset += portion;
    });

    const centerAmount = addSvgElement(chart, "text", {
        x: centerX,
        y: 115,
        "text-anchor": "middle",
        fill: "#17243A",
        "font-size": "16",
        "font-weight": "700"
    });

    centerAmount.textContent = formatMoney(total);

    const centerLabel = addSvgElement(chart, "text", {
        x: centerX,
        y: 138,
        "text-anchor": "middle",
        fill: "#64748B",
        "font-size": "11"
    });

    centerLabel.textContent = "Total spent";

    chartWrapper.appendChild(chart);

    const legend = document.createElement("div");
    legend.className = "budget-chart-legend";

    items.forEach((item, index) => {
        const row = document.createElement("div");
        row.className = "budget-legend-item";

        const dot = document.createElement("span");
        dot.className = "legend-dot";
        dot.style.background = colors[index % colors.length];

        const name = document.createElement("span");
        name.textContent = item.name;

        const value = document.createElement("strong");
        value.textContent =
            `${formatMoney(item.value)} (${(item.value / total * 100).toFixed(1)}%)`;

        row.append(dot, name, value);
        legend.appendChild(row);
    });

    container.append(chartWrapper, legend);
}

// ==========================================
// CASH FLOW TREND CHART
// ==========================================

function renderBudgetCashFlowChart(month) {
    const container = getElement("budget-cashflow-chart");
    if (!container) return;

    container.replaceChildren();

    const transactions = getBudgetTransactions(month);

    if (!transactions.length) {
        showBudgetEmpty(
            container,
            "Your cash flow chart will appear here once you record transactions."
        );
        return;
    }

    const days = {};

    transactions.forEach(transaction => {
        const day = Number(String(transaction.date).slice(8, 10));

        if (!Number.isFinite(day) || day < 1 || day > 31) return;

        if (!days[day]) {
            days[day] = { income: 0, expenses: 0 };
        }

        if (transaction.type === "income") {
            days[day].income += budgetAmount(transaction);
        } else if (transaction.type === "expense") {
            days[day].expenses += budgetAmount(transaction);
        }
    });

    const entries = Object.entries(days)
        .map(([day, values]) => ({
            day: Number(day),
            ...values
        }))
        .sort((a, b) => a.day - b.day);

    if (!entries.length) {
        showBudgetEmpty(container, "No valid transaction dates found.");
        return;
    }

    const width = 600;
    const height = 280;
    const left = 55;
    const right = 25;
    const top = 25;
    const bottom = 45;

    const chartWidth = width - left - right;
    const chartHeight = height - top - bottom;

    const maximum = Math.max(
        ...entries.map(item => Math.max(item.income, item.expenses)),
        1
    );

    const chart = createBudgetSvg(width, height);

    for (let i = 0; i <= 4; i++) {
        const y = top + chartHeight * i / 4;

        addSvgElement(chart, "line", {
            x1: left,
            y1: y,
            x2: width - right,
            y2: y,
            stroke: "#DCE5EF",
            "stroke-width": 1
        });
    }

    function getPoint(index, value) {
        const x = entries.length === 1
            ? left + chartWidth / 2
            : left + index / (entries.length - 1) * chartWidth;

        const y = top + chartHeight -
            (value / maximum * chartHeight);

        return { x, y };
    }

    function drawLine(type, color) {
        const points = entries.map((item, index) => {
            const point = getPoint(index, item[type]);
            return `${point.x},${point.y}`;
        }).join(" ");

        if (entries.length > 1) {
            addSvgElement(chart, "polyline", {
                points,
                fill: "none",
                stroke: color,
                "stroke-width": 3,
                "stroke-linecap": "round",
                "stroke-linejoin": "round"
            });
        }

        entries.forEach((item, index) => {
            const point = getPoint(index, item[type]);

            addSvgElement(chart, "circle", {
                cx: point.x,
                cy: point.y,
                r: 4,
                fill: color
            });
        });
    }

    drawLine("income", "#B08D57");
    drawLine("expenses", "#6687AC");

    entries.forEach((item, index) => {
        const point = getPoint(index, 0);

        const label = addSvgElement(chart, "text", {
            x: point.x,
            y: height - 15,
            "text-anchor": "middle",
            fill: "#64748B",
            "font-size": "11"
        });

        label.textContent = item.day;
    });

    container.appendChild(chart);

    const legend = document.createElement("div");
    legend.className = "budget-line-legend";

    [
        { name: "Income", color: "#B08D57" },
        { name: "Expenses", color: "#6687AC" }
    ].forEach(item => {
        const label = document.createElement("span");

        const dot = document.createElement("span");
        dot.className = "legend-dot";
        dot.style.background = item.color;

        label.append(dot, document.createTextNode(item.name));
        legend.appendChild(label);
    });

    container.appendChild(legend);
}

// ==========================================
// UPDATE ALL BUDGET CHARTS
// ==========================================

function updateBudgetCharts(month, summary) {
    renderIncomeExpenseChart(summary);
    renderBudgetSpendingChart(month);
    renderBudgetCashFlowChart(month);
}

// ==========================================
// MAIN BUDGET UPDATE
// ==========================================

function updateBudget() {
    const month = getSelectedBudgetMonth();
    const summary = getMonthlyBudgetSummary(month);

    setText("budget-total-income", formatMoney(summary.income));
    setText("budget-total-expenses", formatMoney(summary.expenses));
    setText("budget-balance", formatMoney(summary.balance));
    setText("budget-savings-total", formatMoney(summary.savings));

    renderBudgetCategories(month);
    renderBudgetOverview(month);
    renderBudgetTransactions(month);
    renderBudgetGoals();
    updateBudgetInsights(month, summary);
    updateBudgetCharts(month, summary);
}

// ==========================================
// BUDGET OVERVIEW
// ==========================================

function renderBudgetOverview(month) {
    const container = getElement("budget-overview");
    if (!container) return;

    container.replaceChildren();

    const transactions = getBudgetTransactions(month);
    const expenses = transactions.filter(item => item.type === "expense");

    const totalLimit = budgetData.categories.reduce(
        (sum, category) => sum + convertCurrency(
            category.limit || 0,
            category.currency || selectedCurrency
        ),
        0
    );

    const totalSpent = expenses.reduce(
        (sum, item) => sum + budgetAmount(item),
        0
    );

    const remaining = totalLimit - totalSpent;

    container.append(
        createBreakdownItem(
            "Budget allocated",
            totalLimit,
            Math.max(totalLimit, totalSpent, 1)
        ),
        createBreakdownItem(
            "Money spent",
            totalSpent,
            Math.max(totalLimit, totalSpent, 1)
        ),
        createBreakdownItem(
            "Budget remaining",
            Math.max(0, remaining),
            Math.max(totalLimit, totalSpent, 1)
        )
    );
}

// ==========================================
// BUDGET CATEGORIES
// ==========================================

function renderBudgetCategories(month) {
    const container = getElement("budget-categories");
    if (!container) return;

    container.replaceChildren();

    const transactions = getBudgetTransactions(month);

    budgetData.categories.forEach(category => {
        const spent = transactions
            .filter(item =>
                item.type === "expense" &&
                item.category === category.id
            )
            .reduce((sum, item) => sum + budgetAmount(item), 0);

        const limit = convertCurrency(
            category.limit || 0,
            category.currency || selectedCurrency
        );

        const percentage = limit > 0 ? spent / limit * 100 : 0;

        const card = document.createElement("div");
        card.className = "budget-category-card";

        const heading = document.createElement("div");
        heading.className = "breakdown-heading";

        const name = document.createElement("strong");
        name.textContent = category.name;

        const amount = document.createElement("span");
        amount.textContent =
            `${formatMoney(spent)} / ${formatMoney(limit)}`;

        heading.append(name, amount);

        const track = document.createElement("div");
        track.className = "breakdown-track";

        const bar = document.createElement("div");
        bar.className = "breakdown-bar";
        bar.style.width = `${Math.min(100, percentage)}%`;

        if (percentage > 100) {
            bar.classList.add("budget-over-limit");
        }

        track.appendChild(bar);

        const footer = document.createElement("div");
        footer.className = "budget-category-footer";

        const status = document.createElement("span");
        status.textContent = limit <= 0
            ? "No limit set"
            : percentage > 100
                ? `${(percentage - 100).toFixed(0)}% over budget`
                : `${Math.max(0, 100 - percentage).toFixed(0)}% remaining`;

        const actions = document.createElement("div");
        actions.className = "budget-category-actions";

        const edit = document.createElement("button");
        edit.type = "button";
        edit.textContent = "Set limit";

        edit.addEventListener("click", () => {
            const answer = prompt(
                `Monthly limit for ${category.name}:`,
                category.limit || 0
            );

            if (answer === null) return;

            const newLimit = Number(answer);

            if (!Number.isFinite(newLimit) || newLimit < 0) {
                alert("Enter a valid budget limit.");
                return;
            }

            category.limit = newLimit;
            category.currency = selectedCurrency;

            saveBudget();
            updateBudget();
        });

        actions.appendChild(edit);

        const defaultCategories = [
            "housing", "food", "transport", "utilities",
            "shopping", "education", "entertainment", "other"
        ];

        if (!defaultCategories.includes(category.id)) {
            const remove = document.createElement("button");
            remove.type = "button";
            remove.textContent = "Delete";

            remove.addEventListener("click", () => {
                if (!confirm(`Delete the ${category.name} category?`)) return;

                budgetData.categories =
                    budgetData.categories.filter(item => item.id !== category.id);

                saveBudget();
                refreshBudgetCategoryOptions();
                updateBudget();
            });

            actions.appendChild(remove);
        }

        footer.append(status, actions);
        card.append(heading, track, footer);
        container.appendChild(card);
    });
}

// ==========================================
// BUDGET CATEGORY OPTIONS
// ==========================================

function refreshBudgetCategoryOptions() {
    const categorySelect = getElement("budget-transaction-category");
    if (!categorySelect) return;

    const previous = categorySelect.value;
    categorySelect.replaceChildren();

    budgetData.categories.forEach(category => {
        const option = document.createElement("option");
        option.value = category.id;
        option.textContent = category.name;
        categorySelect.appendChild(option);
    });

    if (budgetData.categories.some(item => item.id === previous)) {
        categorySelect.value = previous;
    }
}

// ==========================================
// ADD BUDGET CATEGORY
// ==========================================

function setupBudgetCategoryForm() {
    const button = getElement("add-budget-category");
    if (!button || button.dataset.ready === "true") return;

    button.dataset.ready = "true";

    button.addEventListener("click", () => {
        const name = prompt("Enter the new budget category name:");

        if (!name || !name.trim()) return;

        const cleanName = name.trim();

        if (budgetData.categories.some(
            category => category.name.toLowerCase() === cleanName.toLowerCase()
        )) {
            alert("That category already exists.");
            return;
        }

        budgetData.categories.push({
            id: `custom-${Date.now()}`,
            name: cleanName,
            limit: 0,
            currency: selectedCurrency
        });

        saveBudget();
        refreshBudgetCategoryOptions();
        updateBudget();
    });
}

// ==========================================
// BUDGET TRANSACTION FORM
// ==========================================

function setupBudgetTransactionForm() {
    const form = getElement("budget-transaction-form");
    if (!form || form.dataset.ready === "true") return;

    form.dataset.ready = "true";

    refreshBudgetCategoryOptions();

    form.addEventListener("submit", event => {
        event.preventDefault();

        const type = getElement("budget-transaction-type")?.value;
        const name = getElement("budget-transaction-name")?.value.trim();
        const amount = Number(getElement("budget-transaction-amount")?.value);
        const category = getElement("budget-transaction-category")?.value || "other";
        const date = getElement("budget-transaction-date")?.value ||
            new Date().toISOString().slice(0, 10);
        const notes = getElement("budget-transaction-notes")?.value.trim() || "";

        const message = getElement("budget-transaction-message");

        if (!name || !["income", "expense"].includes(type) ||
            !Number.isFinite(amount) || amount <= 0) {
            if (message) message.textContent =
                "Please enter a name and a valid amount.";
            return;
        }

        budgetData.transactions.push({
            id: crypto.randomUUID(),
            type,
            name,
            amount,
            category,
            date,
            notes,
            currency: selectedCurrency
        });

        saveBudget();
        form.reset();

        if (getElement("budget-transaction-date")) {
            getElement("budget-transaction-date").value =
                new Date().toISOString().slice(0, 10);
        }

        if (message) message.textContent = "Transaction saved.";

        refreshBudgetCategoryOptions();
        updateBudget();
    });
}

// ==========================================
// BUDGET TRANSACTION HISTORY
// ==========================================

function renderBudgetTransactions(month) {
    const container = getElement("budget-transaction-history");
    if (!container) return;

    container.replaceChildren();

    const transactions = getBudgetTransactions(month)
        .slice()
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    if (!transactions.length) {
        container.textContent =
            "No transactions recorded for this month.";
        return;
    }

    transactions.forEach(transaction => {
        const item = document.createElement("div");
        item.className = "budget-transaction-item";

        const details = document.createElement("div");

        const name = document.createElement("strong");
        name.textContent = transaction.name;

        const category = budgetData.categories.find(
            item => item.id === transaction.category
        );

        const description = document.createElement("p");
        description.textContent =
            `${category?.name || "Other"} • ${transaction.date}`;

        details.append(name, description);

        const amount = document.createElement("strong");
        const sign = transaction.type === "income" ? "+" : "−";
        amount.textContent = sign + formatMoney(budgetAmount(transaction));

        amount.className = transaction.type === "income"
            ? "positive-value"
            : "negative-value";

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "delete-button";
        remove.textContent = "Delete";

        remove.addEventListener("click", () => {
            if (!confirm(`Delete transaction "${transaction.name}"?`)) return;

            budgetData.transactions =
                budgetData.transactions.filter(item => item.id !== transaction.id);

            saveBudget();
            updateBudget();
        });

        item.append(details, amount, remove);
        container.appendChild(item);
    });
}

// ==========================================
// SAVINGS GOALS
// ==========================================

function setupBudgetGoalForm() {
    const form = getElement("budget-goal-form");
    if (!form || form.dataset.ready === "true") return;

    form.dataset.ready = "true";

    form.addEventListener("submit", event => {
        event.preventDefault();

        const name = getElement("budget-goal-name")?.value.trim();
        const target = Number(getElement("budget-goal-target")?.value);
        const saved = Number(getElement("budget-goal-saved")?.value || 0);
        const deadline = getElement("budget-goal-deadline")?.value || "";

        const message = getElement("budget-goal-message");

        if (!name || !Number.isFinite(target) || target <= 0 ||
            !Number.isFinite(saved) || saved < 0) {
            if (message) message.textContent =
                "Please enter a valid goal and target amount.";
            return;
        }

        budgetData.goals.push({
            id: crypto.randomUUID(),
            name,
            target,
            saved,
            deadline,
            currency: selectedCurrency
        });

        saveBudget();
        form.reset();

        if (message) message.textContent = "Savings goal added.";

        updateBudget();
    });
}

function renderBudgetGoals() {
    const container = getElement("budget-goals-list");
    if (!container) return;

    container.replaceChildren();

    if (!budgetData.goals.length) {
        container.textContent =
            "You have not created a savings goal yet.";
        return;
    }

    budgetData.goals.forEach(goal => {
        const target = Number(goal.target) || 0;
        const saved = Number(goal.saved) || 0;
        const percentage = target > 0 ? saved / target * 100 : 0;

        const card = document.createElement("div");
        card.className = "budget-goal-card";

        const heading = document.createElement("div");
        heading.className = "breakdown-heading";

        const name = document.createElement("strong");
        name.textContent = goal.name;

        const progressText = document.createElement("span");
        progressText.textContent = `${Math.min(100, percentage).toFixed(0)}%`;

        heading.append(name, progressText);

        const amounts = document.createElement("p");
        amounts.textContent =
            `${formatMoney(convertCurrency(saved, goal.currency || "KES"))} saved of ${formatMoney(convertCurrency(target, goal.currency || "KES"))}`;

        const track = document.createElement("div");
        track.className = "breakdown-track";

        const bar = document.createElement("div");
        bar.className = "breakdown-bar";
        bar.style.width = `${Math.min(100, percentage)}%`;

        track.appendChild(bar);

        const actions = document.createElement("div");
        actions.className = "budget-category-actions";

        const update = document.createElement("button");
        update.type = "button";
        update.textContent = "Update saved amount";

        update.addEventListener("click", () => {
            const answer = prompt(
                "Enter the new total amount saved:",
                goal.saved
            );

            if (answer === null) return;

            const value = Number(answer);

            if (!Number.isFinite(value) || value < 0) {
                alert("Enter a valid amount.");
                return;
            }

            goal.saved = value;
            saveBudget();
            updateBudget();
        });

        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Delete";

        remove.addEventListener("click", () => {
            if (!confirm(`Delete savings goal "${goal.name}"?`)) return;

            budgetData.goals =
                budgetData.goals.filter(item => item.id !== goal.id);

            saveBudget();
            updateBudget();
        });

        actions.append(update, remove);
        card.append(heading, amounts, track, actions);
        container.appendChild(card);
    });
}

// ==========================================
// BUDGET INSIGHTS
// ==========================================

function updateBudgetInsights(month, summary) {
    const container = getElement("budget-insights");
    if (!container) return;

    container.replaceChildren();

    const transactions = getBudgetTransactions(month);
    const expenses = transactions.filter(item => item.type === "expense");

    const messages = [];

    if (summary.income === 0 && summary.expenses === 0) {
        messages.push(
            "Add your income and expenses to begin seeing your monthly budget insights."
        );
    } else {
        if (summary.balance > 0) {
            messages.push(
                `Your recorded income is higher than your expenses by ${formatMoney(summary.balance)}.`
            );
        } else if (summary.balance < 0) {
            messages.push(
                `Your recorded expenses are higher than your income by ${formatMoney(Math.abs(summary.balance))}.`
            );
        } else {
            messages.push("Your recorded income and expenses are currently equal.");
        }

        if (summary.income > 0) {
            const savingsRate = summary.balance / summary.income * 100;

            messages.push(
                `Your current monthly balance is ${savingsRate.toFixed(1)}% of recorded income.`
            );
        }
    }

    budgetData.categories.forEach(category => {
        const spent = expenses
            .filter(item => item.category === category.id)
            .reduce((sum, item) => sum + budgetAmount(item), 0);

        const limit = convertCurrency(
            category.limit || 0,
            category.currency || selectedCurrency
        );

        if (limit > 0 && spent > limit) {
            messages.push(
                `You have exceeded your ${category.name} budget by ${formatMoney(spent - limit)}.`
            );
        }
    });

    messages.forEach(message => {
        const paragraph = document.createElement("p");
        paragraph.textContent = message;
        container.appendChild(paragraph);
    });

    const health = getElement("budget-health");

    if (health) {
        health.textContent = summary.balance < 0
            ? "Expenses exceed income"
            : summary.balance > 0
                ? "Positive monthly balance"
                : "Add your monthly activity";
    }
}

// ==========================================
// BUDGET EVENT LISTENERS
// ==========================================

function setupBudgetPlanner() {
    const monthInput = getElement("budget-month");

    if (monthInput) {
        monthInput.value = getMonthKey();

        if (monthInput.dataset.ready !== "true") {
            monthInput.dataset.ready = "true";
            monthInput.addEventListener("change", updateBudget);
        }
    }

    const dateInput = getElement("budget-transaction-date");

    if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().slice(0, 10);
    }

    setupBudgetCategoryForm();
    setupBudgetTransactionForm();
    setupBudgetGoalForm();

    updateBudget();
}

// ==========================================
// CURRENCY SETTINGS
// ==========================================

function setupCurrency() {
    const selectors = [
        getElement("currency-selector"),
        getElement("settings-currency")
    ].filter(Boolean);

    selectors.forEach(selector => {
        selector.value = selectedCurrency;

        if (selector.dataset.ready === "true") return;
        selector.dataset.ready = "true";

        selector.addEventListener("change", () => {
            if (!exchangeRates[selector.value]) return;

            selectedCurrency = selector.value;
            saveData("nettara_currency", selectedCurrency);

            selectors.forEach(other => {
                other.value = selectedCurrency;
            });

            refreshApp();
            updateBudget();
        });
    });
}

// ==========================================
// NET WORTH GOALS
// ==========================================

function setupNetWorthGoal() {
    const form = getElement("net-worth-goal-form");
    const amountInput = getElement("net-worth-goal-input");
    const dateInput = getElement("net-worth-goal-date");
    const clearButton = getElement("net-worth-goal-clear");
    const message = getElement("net-worth-goal-message");

    if (!form || form.dataset.ready === "true") return;
    form.dataset.ready = "true";

    if (netWorthGoal) {
        if (amountInput) amountInput.value = netWorthGoal.target || "";
        if (dateInput) dateInput.value = netWorthGoal.date || "";
    }

    form.addEventListener("submit", event => {
        event.preventDefault();

        const target = Number(amountInput?.value);

        if (!Number.isFinite(target) || target <= 0) {
            if (message) message.textContent = "Enter a target amount greater than zero.";
            return;
        }

        netWorthGoal = {
            target,
            date: dateInput?.value || ""
        };

        saveData("nettara_net_worth_goal", netWorthGoal);
        renderNetWorthGoal(calculateTotals().netWorth);

        if (message) message.textContent = "Your net worth goal has been saved.";

        if (getElement("net-worth-goal-submit")) {
            getElement("net-worth-goal-submit").textContent = "Update goal";
        }
    });

    clearButton?.addEventListener("click", () => {
        netWorthGoal = null;
        removeData("nettara_net_worth_goal");

        if (amountInput) amountInput.value = "";
        if (dateInput) dateInput.value = "";

        renderNetWorthGoal(calculateTotals().netWorth);

        if (message) message.textContent = "Your goal has been removed.";
    });
}

function renderNetWorthGoal(currentNetWorth) {
    const empty = getElement("net-worth-goal-empty");
    const progressArea = getElement("net-worth-goal-progress-area");
    const status = getElement("net-worth-goal-status");
    const clearButton = getElement("net-worth-goal-clear");
    const submitButton = getElement("net-worth-goal-submit");

    if (!empty || !progressArea) return;

    const hasGoal = netWorthGoal && Number(netWorthGoal.target) > 0;

    empty.hidden = Boolean(hasGoal);
    progressArea.hidden = !hasGoal;

    if (clearButton) clearButton.hidden = !hasGoal;

    if (submitButton) {
        submitButton.textContent = hasGoal ? "Update goal" : "Set goal";
    }

    if (!hasGoal) {
        if (status) status.textContent = "Not set";
        return;
    }

    const target = Number(netWorthGoal.target);
    const current = Number(currentNetWorth) || 0;
    const percentage = Math.max(0, Math.min(100, current / target * 100));

    setText("net-worth-goal-current", formatMoney(current));
    setText("net-worth-goal-target-display", formatMoney(target));
    setText("net-worth-goal-percent", `${percentage.toFixed(1)}% complete`);

    setText(
        "net-worth-goal-date-display",
        netWorthGoal.date
            ? `Target date: ${new Date(`${netWorthGoal.date}T00:00:00`).toLocaleDateString()}`
            : "No target date set"
    );

    if (status) {
        status.textContent = current >= target ? "Goal reached" : "In progress";
    }

    const fill = getElement("net-worth-goal-progress-fill");

    if (fill) {
        fill.style.width = `${percentage}%`;
    }
}

// ==========================================
// DASHBOARD SIMPLE / ADVANCED VIEW
// ==========================================

function setupDashboardView() {
    const buttons = document.querySelectorAll("[data-dashboard-view]");
    if (!buttons.length) return;

    const savedView = loadData(
        "nettara_dashboard_view",
        localStorage.getItem("nettara_dashboard_view")
    );
    const initialView = savedView === "advanced" ? "advanced" : "simple";

    function applyView(view) {
        const advanced = view === "advanced";

        document.body.classList.toggle("dashboard-advanced-view", advanced);

        buttons.forEach(button => {
            const selected = button.dataset.dashboardView === view;

            button.classList.toggle("active", selected);
            button.setAttribute("aria-pressed", String(selected));
        });

        saveData("nettara_dashboard_view", view);
    }

    buttons.forEach(button => {
        if (button.dataset.ready === "true") return;
        button.dataset.ready = "true";

        button.addEventListener("click", () => {
            applyView(
                button.dataset.dashboardView === "advanced"
                    ? "advanced"
                    : "simple"
            );
        });
    });

    applyView(initialView);
}

// ==========================================
// NAVIGATION
// ==========================================

function navigateToSection(sectionName) {
    const target = document.getElementById(sectionName);
    if (!target || !target.classList.contains("page-section")) return false;

    const sections = document.querySelectorAll(".page-section");
    const navLinks = document.querySelectorAll(".nav-link");

    const titles = {
        dashboard: "Dashboard",
        portfolio: "Portfolio",
        assets: "Assets",
        liabilities: "Liabilities",
        "add-record": "Add Record",
        "my-records": "My Records",
        analytics: "Analytics",
        budget: "Budget",
        "our-team": "Our Team",
        settings: "Settings"
    };

    sections.forEach(section => {
        const active = section.id === sectionName;
        section.style.display = active ? "block" : "none";
        section.classList.toggle("active", active);
    });

    navLinks.forEach(link => {
        const active = link.dataset.section === sectionName;
        link.classList.toggle("active", active);
        if (active) {
            link.setAttribute("aria-current", "page");
        } else {
            link.removeAttribute("aria-current");
        }
    });

    setText("page-title", titles[sectionName] || "Dashboard");
    window.scrollTo({
        top: 0,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth"
    });
    getElement("page-title")?.focus({ preventScroll: true });

    if (sectionName === "budget") updateBudget();
    if (sectionName === "analytics") updateAnalytics();
    if (sectionName === "assets") updateAssets();
    if (sectionName === "liabilities") updateLiabilities();
    if (sectionName === "my-records") renderRecords();

    return true;
}

function setupNavigation() {
    const links = document.querySelectorAll(".nav-link, .quick-action");

    links.forEach(link => {
        if (link.dataset.ready === "true") return;
        link.dataset.ready = "true";

        link.addEventListener("click", event => {
            const href = link.getAttribute("href") || "";
            const sectionName =
                link.dataset.section || href.replace(/^#/, "");

            if (!navigateToSection(sectionName)) return;
            event.preventDefault();
        });
    });
}

// ==========================================
// REFRESH APP — LEGACY VERSION
// ==========================================

function refreshAppLegacy() {
    updateDashboard();
    updatePortfolio();
    updateAssetsLegacy();
    updateLiabilitiesLegacy();
    renderRecordsLegacy();
    updateAnalytics();
}

// ==========================================
// NETTARA - DASHBOARD CHART UPGRADE
// ==========================================

function createDashboardBar(label, value, maximum, color) {
    const wrapper = document.createElement("div");
    wrapper.style.marginBottom = "19px";

    const heading = document.createElement("div");
    heading.className = "breakdown-heading";

    const name = document.createElement("span");
    name.textContent = label;

    const amount = document.createElement("strong");
    amount.textContent = formatMoney(value);

    heading.append(name, amount);

    const track = document.createElement("div");
    track.className = "breakdown-track";
    track.style.height = "12px";
    track.style.background = "#EAF0F7";
    track.style.borderRadius = "20px";
    track.style.overflow = "hidden";

    const bar = document.createElement("div");
    bar.style.height = "100%";
    bar.style.width =
        `${maximum > 0 ? Math.max(0, value / maximum * 100) : 0}%`;
    bar.style.background = color;
    bar.style.borderRadius = "20px";
    bar.style.transition = "width 0.4s ease";

    track.appendChild(bar);
    wrapper.append(heading, track);

    return wrapper;
}

// ==========================================
// WEALTH GROWTH CHART
// ==========================================

function updateWealthHistory(netWorth) {
    const today = new Date().toLocaleDateString("en-CA");

    const existing = wealthHistory.find(item => item.date === today);

    if (existing) {
        existing.value = netWorth;
    } else {
        wealthHistory.push({
            date: today,
            value: netWorth
        });
    }

    wealthHistory = wealthHistory
        .filter(item => Number.isFinite(Number(item.value)))
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-30);

    saveData("nettara_history", wealthHistory);

    const containers = [
        getElement("analytics-wealth-history"),
        getElement("dashboard-wealth-growth")
    ].filter(Boolean);

    containers.forEach(container => {
        container.replaceChildren();

        if (wealthHistory.length < 2) {
            const message = document.createElement("p");
            message.className = "chart-empty-message";
            message.textContent =
                "Your wealth growth chart will develop as NETTARA saves snapshots on different days.";

            container.appendChild(message);
            return;
        }

        const width = 600;
        const height = 260;

        const padding = {
            top: 25,
            right: 25,
            bottom: 45,
            left: 65
        };

        const chartWidth = width - padding.left - padding.right;
        const chartHeight = height - padding.top - padding.bottom;

        const values = wealthHistory.map(item => Number(item.value));

        const minimum = Math.min(...values);
        const maximum = Math.max(...values);
        const range = Math.max(maximum - minimum, 1);

        const svg = createBudgetSvg(width, height);

        svg.setAttribute("role", "img");
        svg.setAttribute("aria-label", "Daily net worth history chart");

        for (let i = 0; i <= 4; i++) {
            const y = padding.top + chartHeight * i / 4;

            addSvgElement(svg, "line", {
                x1: padding.left,
                y1: y,
                x2: width - padding.right,
                y2: y,
                stroke: "#DCE5EF",
                "stroke-width": 1
            });
        }

        const points = wealthHistory.map((item, index) => {
            const x = wealthHistory.length === 1
                ? padding.left + chartWidth / 2
                : padding.left +
                    index / (wealthHistory.length - 1) * chartWidth;

            const y = padding.top + chartHeight -
                ((Number(item.value) - minimum) / range * chartHeight);

            return { x, y, item };
        });

        const linePoints = points
            .map(point => `${point.x},${point.y}`)
            .join(" ");

        addSvgElement(svg, "polyline", {
            points: linePoints,
            fill: "none",
            stroke: "#B08D57",
            "stroke-width": 4,
            "stroke-linecap": "round",
            "stroke-linejoin": "round"
        });

        points.forEach(point => {
            const circle = addSvgElement(svg, "circle", {
                cx: point.x,
                cy: point.y,
                r: 5,
                fill: "#14243D",
                stroke: "#FFFFFF",
                "stroke-width": 2
            });

            const tooltip = addSvgElement(circle, "title");
            tooltip.textContent =
                `${point.item.date}: ${formatMoney(point.item.value)}`;
        });

        const firstLabel = addSvgElement(svg, "text", {
            x: padding.left,
            y: height - 12,
            fill: "#64748B",
            "font-size": 11
        });

        firstLabel.textContent = wealthHistory[0].date;

        const lastLabel = addSvgElement(svg, "text", {
            x: width - padding.right,
            y: height - 12,
            fill: "#64748B",
            "font-size": 11,
            "text-anchor": "end"
        });

        lastLabel.textContent =
            wealthHistory[wealthHistory.length - 1].date;

        container.appendChild(svg);
    });
}

// ==========================================
// MONTHLY PERFORMANCE CHART
// ==========================================

function updateDashboardMonthlyPerformance() {
    const container = getElement("dashboard-monthly-performance");
    if (!container) return;

    container.replaceChildren();

    const month = getMonthKey();
    const transactions = getBudgetTransactions(month);

    const income = transactions
        .filter(item => item.type === "income")
        .reduce((sum, item) => sum + budgetAmount(item), 0);

    const expenses = transactions
        .filter(item => item.type === "expense")
        .reduce((sum, item) => sum + budgetAmount(item), 0);

    if (income === 0 && expenses === 0) {
        container.textContent =
            "Record income and expenses in Budget to see your monthly performance here.";
        return;
    }

    const heading = document.createElement("p");
    heading.textContent = "Current month's recorded cash flow";
    heading.style.color = "#64748B";
    heading.style.fontSize = "12px";
    heading.style.marginBottom = "18px";

    container.appendChild(heading);

    const maximum = Math.max(income, expenses, 1);

    container.append(
        createDashboardBar("Income", income, maximum, "#B08D57"),
        createDashboardBar("Expenses", expenses, maximum, "#6687AC")
    );

    const balance = income - expenses;

    const result = document.createElement("p");
    result.style.marginTop = "15px";
    result.style.fontSize = "13px";
    result.style.fontWeight = "700";
    result.style.color = balance >= 0 ? "#16866A" : "#D9534F";

    result.textContent = balance >= 0
        ? `Positive balance: ${formatMoney(balance)}`
        : `Expenses exceed income by ${formatMoney(Math.abs(balance))}`;

    container.appendChild(result);
}

// ==========================================
// ASSET COMPOSITION CHART
// ==========================================

function updateDashboardAssetGrowth() {
    const container = getElement("dashboard-asset-growth");
    if (!container) return;

    container.replaceChildren();

    const categories = {
        Cash: convertCurrency(DEMO_FINANCES.cash, "KES"),
        Property: convertCurrency(DEMO_FINANCES.property, "KES"),
        Vehicles: convertCurrency(DEMO_FINANCES.vehicles, "KES"),
        Investments: convertCurrency(DEMO_FINANCES.investments, "KES")
    };

    records.forEach(record => {
        if (!["asset", "investment"].includes(record.type)) return;

        const category = record.category ||
            (record.type === "investment" ? "Investments" : "Other");

        categories[category] = (categories[category] || 0) +
            convertCurrency(
                record.amount,
                record.currency || "KES"
            );
    });

    const items = Object.entries(categories)
        .filter(([, value]) => value > 0)
        .sort((a, b) => b[1] - a[1]);

    if (!items.length) {
        container.textContent = "No asset information available.";
        return;
    }

    const maximum = Math.max(...items.map(([, value]) => value));

    const heading = document.createElement("p");
    heading.textContent = "Your assets grouped by category";
    heading.style.color = "#64748B";
    heading.style.fontSize = "12px";
    heading.style.marginBottom = "18px";

    container.appendChild(heading);

    items.forEach(([name, value], index) => {
        container.appendChild(
            createDashboardBar(
                name,
                value,
                maximum,
                index % 2 === 0 ? "#B08D57" : "#263F60"
            )
        );
    });
}

// ==========================================
// INVESTMENT PERFORMANCE CHART
// ==========================================

function updateDashboardInvestmentPerformance() {
    const container = getElement("dashboard-investment-performance");
    if (!container) return;

    container.replaceChildren();

    const investments = records.filter(
        record => record.type === "investment"
    );

    if (!investments.length) {
        container.textContent =
            "Add investment records to compare invested capital with current value.";
        return;
    }

    let invested = 0;
    let currentValue = 0;

    investments.forEach(record => {
        const currency = record.currency || "KES";

        invested += convertCurrency(
            record.investmentCost ?? record.amount,
            currency
        );

        currentValue += convertCurrency(
            record.amount,
            currency
        );
    });

    const gain = currentValue - invested;
    const maximum = Math.max(invested, currentValue, 1);

    const heading = document.createElement("p");
    heading.textContent = "Recorded investment holdings";
    heading.style.color = "#64748B";
    heading.style.fontSize = "12px";
    heading.style.marginBottom = "18px";

    container.appendChild(heading);

    container.append(
        createDashboardBar(
            "Invested capital",
            invested,
            maximum,
            "#6687AC"
        ),
        createDashboardBar(
            "Current value",
            currentValue,
            maximum,
            "#B08D57"
        )
    );

    const result = document.createElement("p");
    result.style.marginTop = "15px";
    result.style.fontWeight = "700";
    result.style.fontSize = "13px";
    result.style.color = gain >= 0 ? "#16866A" : "#D9534F";

    result.textContent =
        `${gain >= 0 ? "Gain" : "Loss"}: ${formatMoney(Math.abs(gain))}`;

    container.appendChild(result);
}

// ==========================================
// UPDATE ALL DASHBOARD PERFORMANCE CHARTS
// ==========================================

function updateDashboardPerformance(totals) {
    updateDashboardMonthlyPerformance();
    updateDashboardAssetGrowth();
    updateDashboardInvestmentPerformance();
}

// ==========================================
// NETTARA — ASSETS, LIABILITIES & RECORDS UPGRADE
// ==========================================

// CATEGORY HELPERS

function getRecordCategory(record) {
    const category = String(record.category || "").toLowerCase();

    if (category.includes("cash") || category.includes("saving")) return "Cash";
    if (category.includes("property") || category.includes("real estate")) return "Property";
    if (category.includes("vehicle") || category.includes("car")) return "Vehicles";

    if (
        category.includes("investment") ||
        category.includes("share") ||
        category.includes("stock") ||
        category.includes("bond") ||
        category.includes("business")
    ) return "Investments";

    if (record.type === "investment") return "Investments";

    return "Other Assets";
}

function getRecordValue(record) {
    return convertCurrency(
        record.amount,
        record.currency || "KES"
    );
}

// HORIZONTAL BAR CHART

function renderHorizontalBars(container, items) {
    if (!container) return;

    container.replaceChildren();

    const validItems = items
        .filter(item => Number(item.value) > 0)
        .sort((a, b) => b.value - a.value);

    if (!validItems.length) {
        container.textContent = "No financial data available yet.";
        return;
    }

    const maximum = Math.max(...validItems.map(item => item.value));

    validItems.forEach(item => {
        const row = document.createElement("div");
        row.className = "wealth-bar-row";

        const heading = document.createElement("div");
        heading.className = "wealth-bar-heading";

        const name = document.createElement("span");
        name.textContent = item.name;

        const amount = document.createElement("strong");
        amount.textContent = formatMoney(item.value);

        heading.append(name, amount);

        const track = document.createElement("div");
        track.className = "wealth-bar-track";

        const fill = document.createElement("div");
        fill.className = "wealth-bar-fill";

        fill.style.width =
            `${Math.max(0, Math.min(100, item.value / maximum * 100))}%`;

        track.appendChild(fill);
        row.append(heading, track);
        container.appendChild(row);
    });
}

// TABLE BUILDER

function buildDataTable(container, headers, rows, emptyMessage) {
    if (!container) return;

    container.replaceChildren();

    const table = document.createElement("table");
    table.className = "financial-data-table";

    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");

    headers.forEach(header => {
        const th = document.createElement("th");
        th.textContent = header;
        headerRow.appendChild(th);
    });

    thead.appendChild(headerRow);

    const tbody = document.createElement("tbody");

    if (!rows.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = headers.length;
        cell.className = "table-empty-state";
        cell.textContent = emptyMessage;

        row.appendChild(cell);
        tbody.appendChild(row);
    } else {
        rows.forEach(values => {
            const row = document.createElement("tr");

            values.forEach(value => {
                const cell = document.createElement("td");

                if (value instanceof Node) {
                    cell.appendChild(value);
                } else {
                    cell.textContent = String(value ?? "");
                }

                row.appendChild(cell);
            });

            tbody.appendChild(row);
        });
    }

    table.append(thead, tbody);

    const wrapper = document.createElement("div");
    wrapper.className = "financial-table-wrap";
    wrapper.appendChild(table);

    container.appendChild(wrapper);
}

// ==========================================
// ASSETS PAGE — UPGRADED VERSION
// ==========================================

function updateAssets() {
    const assetRecords = records.filter(record =>
        record.type === "asset" || record.type === "investment"
    );

    const categories = {
        Cash: convertCurrency(DEMO_FINANCES.cash, "KES"),
        Property: convertCurrency(DEMO_FINANCES.property, "KES"),
        Vehicles: convertCurrency(DEMO_FINANCES.vehicles, "KES"),
        Investments: convertCurrency(DEMO_FINANCES.investments, "KES")
    };

    assetRecords.forEach(record => {
        const category = getRecordCategory(record);

        categories[category] =
            (categories[category] || 0) + getRecordValue(record);
    });

    const totalAssets = Object.values(categories)
        .reduce((sum, value) => sum + value, 0);

    setText("assets-total-value", formatMoney(totalAssets));
    setText("assets-cash-value", formatMoney(categories.Cash));
    setText("assets-property-value", formatMoney(categories.Property));
    setText("assets-vehicles-value", formatMoney(categories.Vehicles));
    setText("assets-investments-value", formatMoney(categories.Investments));

    setText("assets-record-count", assetRecords.length);
    setText("assets-count", assetRecords.length);

    createDonutChart(
        getElement("assets-allocation-chart"),
        Object.entries(categories).map(([name, value]) => ({
            name,
            value
        }))
    );

    renderHorizontalBars(
        getElement("assets-breakdown-chart"),
        Object.entries(categories).map(([name, value]) => ({
            name,
            value
        }))
    );

    const body = getElement("assets-table");

    if (body) {
        body.replaceChildren();

        if (!assetRecords.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = 4;
            cell.textContent = "You haven't added any assets yet.";

            row.appendChild(cell);
            body.appendChild(row);
        } else {
            assetRecords.forEach(record => {
                const row = document.createElement("tr");

                const values = [
                    record.name,
                    getRecordCategory(record),
                    formatMoney(getRecordValue(record)),
                    record.assetDate || "Not provided"
                ];

                values.forEach(value => {
                    const cell = document.createElement("td");
                    cell.textContent = value;
                    row.appendChild(cell);
                });

                body.appendChild(row);
            });
        }
    }
}

// ==========================================
// LIABILITIES PAGE — UPGRADED VERSION
// ==========================================

function updateLiabilities() {
    const liabilityRecords = records.filter(
        record => record.type === "liability"
    );

    const startingLiabilities =
        convertCurrency(DEMO_FINANCES.liabilities, "KES");

    const recordedLiabilities = liabilityRecords.reduce(
        (sum, record) => sum + getRecordValue(record),
        0
    );

    const totalLiabilities =
        startingLiabilities + recordedLiabilities;

    const monthlyRepayments = liabilityRecords.reduce(
        (sum, record) => sum + convertCurrency(
            record.monthlyRepayment || 0,
            record.currency || "KES"
        ),
        0
    );

    setText("liabilities-total", formatMoney(totalLiabilities));
    setText("liabilities-count", liabilityRecords.length);
    setText("liabilities-monthly-value", formatMoney(monthlyRepayments));
    setText("liabilities-record-count", liabilityRecords.length);

    createDonutChart(
        getElement("liabilities-allocation-chart"),
        [
            {
                name: "Starting liabilities",
                value: startingLiabilities
            },
            {
                name: "Your recorded liabilities",
                value: recordedLiabilities
            }
        ]
    );

    renderHorizontalBars(
        getElement("liabilities-breakdown-chart"),
        [
            {
                name: "Starting liabilities",
                value: startingLiabilities
            },
            ...liabilityRecords.map(record => ({
                name: record.name,
                value: getRecordValue(record)
            }))
        ]
    );

    const body = getElement("liabilities-table");

    if (!body) return;

    body.replaceChildren();

    if (!liabilityRecords.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 6;
        cell.textContent = "You haven't added any liabilities yet.";

        row.appendChild(cell);
        body.appendChild(row);
        return;
    }

    liabilityRecords.forEach(record => {
        const currency = record.currency || "KES";

        const values = [
            record.name,
            formatMoney(convertCurrency(
                record.originalLiabilityAmount ?? record.amount,
                currency
            )),
            formatMoney(getRecordValue(record)),
            `${Number(record.interestRate || 0).toFixed(2)}%`,
            formatMoney(convertCurrency(
                record.monthlyRepayment || 0,
                currency
            )),
            record.liabilityDate || "Not provided"
        ];

        const row = document.createElement("tr");

        values.forEach(value => {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.appendChild(cell);
        });

        body.appendChild(row);
    });
}

// ==========================================
// MY RECORDS OVERVIEW
// ==========================================

function updateRecordsOverview() {
    const recordedAssets = records
        .filter(record =>
            record.type === "asset" || record.type === "investment"
        )
        .reduce((sum, record) => sum + getRecordValue(record), 0);

    const recordedLiabilities = records
        .filter(record => record.type === "liability")
        .reduce((sum, record) => sum + getRecordValue(record), 0);

    setText("records-total-count", records.length);
    setText("records-assets-total", formatMoney(recordedAssets));
    setText("records-liabilities-total", formatMoney(recordedLiabilities));

    const categoryTotals = {};

    records.forEach(record => {
        let category;

        if (record.type === "liability") {
            category = "Liabilities";
        } else {
            category = getRecordCategory(record);
        }

        categoryTotals[category] =
            (categoryTotals[category] || 0) + getRecordValue(record);
    });

    renderHorizontalBars(
        getElement("records-category-chart"),
        Object.entries(categoryTotals).map(([name, value]) => ({
            name,
            value
        }))
    );
}

// ==========================================
// MY RECORDS SEARCH AND FILTERS
// ==========================================

function setupRecordsFilters() {
    const search = getElement("records-search");
    const filter = getElement("records-type-filter");

    if (search && search.dataset.bound !== "true") {
        search.dataset.bound = "true";
        search.addEventListener("input", renderRecords);
    }

    if (filter && filter.dataset.bound !== "true") {
        filter.dataset.bound = "true";
        filter.addEventListener("change", renderRecords);
    }
}

// ==========================================
// MY RECORDS DISPLAY — UPGRADED VERSION
// ==========================================

function renderRecords() {
    const container =
        getElement("records-container") ||
        getElement("records-list");

    updateRecordsOverview();

    if (!container) return;

    const searchTerm =
        (getElement("records-search")?.value || "").toLowerCase().trim();

    const selectedType =
        getElement("records-type-filter")?.value || "all";

    const filteredRecords = records.filter(record => {
        const matchesSearch =
            String(record.name || "").toLowerCase().includes(searchTerm) ||
            String(record.category || "").toLowerCase().includes(searchTerm) ||
            String(record.type || "").toLowerCase().includes(searchTerm);

        const matchesType =
            selectedType === "all" || record.type === selectedType;

        return matchesSearch && matchesType;
    });

    setText("records-visible-count", filteredRecords.length);

    container.replaceChildren();

    if (!filteredRecords.length) {
        const empty = document.createElement("div");
        empty.className = "table-empty-state";

        const message = document.createElement("p");
        message.textContent = records.length
            ? "No records match your search. Try another term or clear your filters."
            : "No financial records yet. Add one to start building your financial picture.";
        empty.appendChild(message);

        const action = document.createElement("button");
        action.type = "button";
        action.className = "primary-button";
        if (records.length) {
            action.textContent = "Clear search and filters";
            action.addEventListener("click", () => {
                getElement("records-search").value = "";
                getElement("records-type-filter").value = "all";
                renderRecords();
            });
        } else {
            action.textContent = "Add your first record";
            action.addEventListener("click", () => navigateToSection("add-record"));
        }
        empty.appendChild(action);

        container.appendChild(empty);
        return;
    }

    filteredRecords.slice().reverse().forEach(record => {
        const item = document.createElement("div");
        item.className = "record-item";

        const details = document.createElement("div");
        details.className = "record-item-details";

        const name = document.createElement("strong");
        name.textContent = record.name;

        const description = document.createElement("p");
        description.textContent =
            `${record.type.charAt(0).toUpperCase() + record.type.slice(1)} • ${record.category || "Other"} • ${record.currency || "KES"}`;

        details.append(name, description);

        const amount = document.createElement("strong");
        amount.className = "record-item-amount";
        amount.textContent = formatMoney(getRecordValue(record));

        const actions = document.createElement("div");
        actions.className = "record-actions";

        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "edit-button";
        editButton.textContent = "Edit";

        editButton.addEventListener("click", () => {
            editRecord(record.id);
        });

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "delete-button";
        deleteButton.textContent = "Delete";

        deleteButton.addEventListener("click", () => {
            if (!confirm(`Delete "${record.name}"?`)) return;

            records = records.filter(item => item.id !== record.id);

            saveRecords();
            refreshApp();
        });

        actions.append(editButton, deleteButton);
        item.append(details, amount, actions);

        container.appendChild(item);
    });
}

// ==========================================
// REFRESH APP — UPDATED VERSION
// ==========================================

function refreshApp() {
    updateDashboard();
    updatePortfolio();
    updateAssets();
    updateLiabilities();
    renderRecords();
    setupRecordsFilters();
    updateAnalytics();
}

// ==========================================
// START NETTARA
// ==========================================

async function startNettara() {
    setupPwaInstall();

    if (LOCAL_API_ENABLED) {
        try {
            await loadLocalServerState();
        } catch (error) {
            setStorageStatus(
                `Local PostgreSQL is unavailable. Your data remains on this device. ${error.message}`,
                true
            );
            console.error("NETTARA could not load local database state:", error);
        }
    }

    setupNavigation();
    setupDashboardView();
    setupNetWorthGoal();
    setupCurrency();
    setupRecordForm();
    setupBudgetPlanner();
    setupRecordsFilters();

    refreshApp();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startNettara, { once: true });
} else {
    startNettara();
}

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js", {
            updateViaCache: "none"
        }).catch(error => {
            console.error("NETTARA service worker registration failed:", error);
        });
    }, { once: true });
}