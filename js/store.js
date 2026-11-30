/**
 * Dukaan Dost — Offline-First Local Kirana Store State
 * Persists sales, stock, customer udhaar, supplier payments, and shop expenses in localStorage.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'dukaan_dost_store_v1';

  function todayIsoDate() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function createSeedState() {
    const today = todayIsoDate();
    const now = Date.now();
    return {
      shopName: 'Apna Kirana Store',
      language: 'en-IN',
      voiceSpeed: 0.92,
      voiceMuted: false,
      inventory: [
        { id: 'tea', name: 'Tea Packets', aliases: ['tea', 'chai', 'chai patti', 'chay', 'चाय', 'चाय पत्ती', 'চা', 'ಚಹಾ', 'டீ', 'టీ'], unit: 'packet', stock: 18, minStock: 6, price: 20 },
        { id: 'sugar', name: 'Sugar', aliases: ['sugar', 'cheeni', 'chini', 'shakkar', 'चीनी', 'शक्कर', 'চিনি', 'ಸಕ್ಕರೆ', 'சர்க்கரை'], unit: 'kg', stock: 3, minStock: 8, price: 45 },
        { id: 'atta', name: 'Wheat Flour (Atta)', aliases: ['atta', 'aata', 'flour', 'gehu', 'आटा', 'আটা', 'గోధుమ పిండి'], unit: 'kg', stock: 22, minStock: 10, price: 38 },
        { id: 'rice', name: 'Basmati Rice', aliases: ['rice', 'chawal', 'chaawal', 'basmati', 'चावल', 'চাল', 'ಅಕ್ಕಿ', 'அரிசி'], unit: 'kg', stock: 4, minStock: 10, price: 75 },
        { id: 'oil', name: 'Cooking Oil', aliases: ['oil', 'tel', 'refined oil', 'mustard oil', 'तेल', 'তেল', 'ಎಣ್ಣೆ', 'எண்ணெய்'], unit: 'litre', stock: 5, minStock: 6, price: 145 },
        { id: 'milk', name: 'Milk', aliases: ['milk', 'doodh', 'dudh', 'दूध', 'দুধ', 'ಹಾಲು', 'பால்', 'పాలు'], unit: 'packet', stock: 4, minStock: 10, price: 30 },
        { id: 'parleg', name: 'Parle-G Biscuit', aliases: ['parle-g', 'parle g', 'parleg', 'biscuit', 'biscuits', 'बिस्कुट', 'পারলে', 'বিস্কুট'], unit: 'packet', stock: 32, minStock: 10, price: 10 },
        { id: 'dal', name: 'Toor Dal', aliases: ['dal', 'daal', 'toor dal', 'arhar', 'दाल', 'ডাল', 'ಬೇಳೆ', 'பருப்பு'], unit: 'kg', stock: 9, minStock: 5, price: 130 },
        { id: 'soap', name: 'Bath Soap', aliases: ['soap', 'sabun', 'साबुन', 'সাবান', 'ಸಾಬೂನು', 'சோப்பு'], unit: 'piece', stock: 14, minStock: 6, price: 35 },
        { id: 'salt', name: 'Salt', aliases: ['salt', 'namak', 'नमक', 'নুন', 'ಲবণ', 'ಉಪ್ಪು', 'உப்பு'], unit: 'packet', stock: 2, minStock: 6, price: 22 }
      ],
      customers: [
        { id: 'cust-ravi', name: 'Ravi', phone: '', balance: 180, updatedAt: now - 3600000 * 5 },
        { id: 'cust-sunita', name: 'Sunita', phone: '', balance: 320, updatedAt: now - 3600000 * 14 },
        { id: 'cust-mohan', name: 'Mohan', phone: '', balance: 95, updatedAt: now - 3600000 * 24 }
      ],
      suppliers: [
        { id: 'sup-sharma', name: 'Sharma Wholesale', balance: 1200, updatedAt: now - 3600000 * 48 },
        { id: 'sup-metro', name: 'Metro Distributors', balance: 650, updatedAt: now - 3600000 * 72 }
      ],
      sales: [
        { id: 's-1', date: today, timestamp: now - 3600000 * 3, item: 'Sugar', qty: 4, unit: 'kg', amount: 180, mode: 'cash', customer: '' },
        { id: 's-2', date: today, timestamp: now - 3600000 * 2.5, item: 'Tea Packets', qty: 5, unit: 'packet', amount: 100, mode: 'upi', customer: '' },
        { id: 's-3', date: today, timestamp: now - 3600000 * 1.5, item: 'Cooking Oil', qty: 2, unit: 'litre', amount: 290, mode: 'cash', customer: '' },
        { id: 's-4', date: today, timestamp: now - 3600000 * 0.8, item: 'Parle-G Biscuit', qty: 6, unit: 'packet', amount: 60, mode: 'udhaar', customer: 'Ravi' }
      ],
      expenses: [
        { id: 'e-1', date: today, timestamp: now - 3600000 * 4, category: 'Electricity / Shop', note: 'Tea & cleaning', amount: 80 }
      ],
      payments: [
        { id: 'p-1', date: today, timestamp: now - 3600000 * 2, kind: 'customer', party: 'Sunita', amount: 150 }
      ]
    };
  }

  let state = loadState();

  function loadState() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seed = createSeedState();
        saveState(seed);
        return seed;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.inventory)) {
        return createSeedState();
      }
      return parsed;
    } catch (e) {
      return createSeedState();
    }
  }

  function saveState(nextState) {
    state = nextState || state;
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // Ignore quota errors cleanly
    }
  }

  function getState() {
    return state;
  }

  function resetDemoData() {
    const lang = state.language || 'en-IN';
    const seed = createSeedState();
    seed.language = lang;
    saveState(seed);
    return state;
  }

  function setSetting(key, value) {
    state[key] = value;
    saveState();
  }

  function findInventoryItem(nameOrQuery) {
    if (!nameOrQuery) return null;
    const q = String(nameOrQuery).trim().toLowerCase();
    // Exact name or alias first
    for (let i = 0; i < state.inventory.length; i++) {
      const item = state.inventory[i];
      if (item.name.toLowerCase() === q) return item;
      if (item.aliases && item.aliases.some(function (a) { return a.toLowerCase() === q; })) return item;
    }
    // Substring match
    for (let i = 0; i < state.inventory.length; i++) {
      const item = state.inventory[i];
      if (item.name.toLowerCase().includes(q) || q.includes(item.name.toLowerCase())) return item;
      if (item.aliases && item.aliases.some(function (a) { return q.includes(a.toLowerCase()) || a.toLowerCase().includes(q); })) {
        return item;
      }
    }
    return null;
  }

  function findOrCreateCustomer(name) {
    const clean = titleCase(name);
    let found = state.customers.find(function (c) {
      return c.name.toLowerCase() === clean.toLowerCase();
    });
    if (!found) {
      found = { id: 'cust-' + Date.now(), name: clean, phone: '', balance: 0, updatedAt: Date.now() };
      state.customers.unshift(found);
    }
    return found;
  }

  function findOrCreateSupplier(name) {
    const clean = titleCase(name);
    let found = state.suppliers.find(function (s) {
      return s.name.toLowerCase() === clean.toLowerCase() || s.name.toLowerCase().includes(clean.toLowerCase());
    });
    if (!found) {
      found = { id: 'sup-' + Date.now(), name: clean, balance: 0, updatedAt: Date.now() };
      state.suppliers.unshift(found);
    }
    return found;
  }

  function titleCase(str) {
    return String(str || '')
      .trim()
      .split(/\s+/)
      .map(function (w) { return w ? w.charAt(0).toUpperCase() + w.slice(1) : ''; })
      .join(' ');
  }

  function recordSale(entry) {
    const qty = Number(entry.qty) || 1;
    const amount = Number(entry.amount) || 0;
    const mode = entry.mode || 'cash';
    const customerName = entry.customer ? titleCase(entry.customer) : '';

    let invItem = findInventoryItem(entry.item);
    const displayName = invItem ? invItem.name : titleCase(entry.item);
    const unit = entry.unit || (invItem ? invItem.unit : 'unit');

    if (invItem) {
      invItem.stock = Math.max(0, Number(invItem.stock) - qty);
    } else if (displayName) {
      invItem = {
        id: 'item-' + Date.now(),
        name: displayName,
        aliases: [displayName.toLowerCase()],
        unit: unit,
        stock: 0,
        minStock: 5,
        price: qty > 0 ? Math.round(amount / qty) : amount
      };
      state.inventory.push(invItem);
    }

    if (mode === 'udhaar' && customerName) {
      const cust = findOrCreateCustomer(customerName);
      cust.balance = Math.round((cust.balance + amount) * 100) / 100;
      cust.updatedAt = Date.now();
    }

    const sale = {
      id: 's-' + Date.now(),
      date: todayIsoDate(),
      timestamp: Date.now(),
      item: displayName,
      qty: qty,
      unit: unit,
      amount: amount,
      mode: mode,
      customer: customerName
    };
    state.sales.unshift(sale);
    saveState();
    return { sale: sale, invItem: invItem };
  }

  function recordStockDelivery(entry) {
    const qty = Number(entry.qty) || 1;
    const unit = entry.unit || 'unit';
    const cost = Number(entry.amount) || 0;
    let invItem = findInventoryItem(entry.item);
    if (invItem) {
      invItem.stock = Number(invItem.stock) + qty;
    } else {
      invItem = {
        id: 'item-' + Date.now(),
        name: titleCase(entry.item),
        aliases: [String(entry.item).toLowerCase()],
        unit: unit,
        stock: qty,
        minStock: 5,
        price: 0
      };
      state.inventory.push(invItem);
    }

    if (entry.supplier && cost > 0) {
      const sup = findOrCreateSupplier(entry.supplier);
      if (entry.mode === 'paid' || entry.mode === 'cash' || entry.mode === 'upi') {
        sup.balance = Math.max(0, sup.balance - cost);
      } else {
        sup.balance += cost;
      }
      sup.updatedAt = Date.now();
    }

    if (cost > 0 && (entry.mode === 'paid' || entry.mode === 'cash' || entry.mode === 'upi')) {
      state.expenses.unshift({
        id: 'e-' + Date.now(),
        date: todayIsoDate(),
        timestamp: Date.now(),
        category: 'Stock Purchase',
        note: qty + ' ' + unit + ' ' + invItem.name,
        amount: cost
      });
    }

    saveState();
    return { invItem: invItem, addedQty: qty };
  }

  function recordCustomerPayment(customerName, amount) {
    const amt = Number(amount) || 0;
    const cust = findOrCreateCustomer(customerName);
    cust.balance = Math.max(0, Math.round((cust.balance - amt) * 100) / 100);
    cust.updatedAt = Date.now();
    state.payments.unshift({
      id: 'p-' + Date.now(),
      date: todayIsoDate(),
      timestamp: Date.now(),
      kind: 'customer',
      party: cust.name,
      amount: amt
    });
    saveState();
    return cust;
  }

  function recordSupplierPayment(supplierName, amount) {
    const amt = Number(amount) || 0;
    const sup = findOrCreateSupplier(supplierName);
    sup.balance = Math.max(0, Math.round((sup.balance - amt) * 100) / 100);
    sup.updatedAt = Date.now();
    state.payments.unshift({
      id: 'p-' + Date.now(),
      date: todayIsoDate(),
      timestamp: Date.now(),
      kind: 'supplier',
      party: sup.name,
      amount: amt
    });
    saveState();
    return sup;
  }

  function recordExpense(note, amount) {
    const amt = Number(amount) || 0;
    const exp = {
      id: 'e-' + Date.now(),
      date: todayIsoDate(),
      timestamp: Date.now(),
      category: 'Shop Expense',
      note: titleCase(note || 'Misc expense'),
      amount: amt
    };
    state.expenses.unshift(exp);
    saveState();
    return exp;
  }

  function getTodaySummary() {
    const today = todayIsoDate();
    const todaySales = state.sales.filter(function (s) { return s.date === today; });
    const todayExpenses = state.expenses.filter(function (e) { return e.date === today; });
    const todayPayments = state.payments.filter(function (p) { return p.date === today; });

    let totalSales = 0;
    let cashSales = 0;
    let upiSales = 0;
    let udhaarSales = 0;
    const itemMap = {};

    todaySales.forEach(function (s) {
      totalSales += s.amount;
      if (s.mode === 'cash' || s.mode === 'paid') cashSales += s.amount;
      else if (s.mode === 'upi') upiSales += s.amount;
      else if (s.mode === 'udhaar') udhaarSales += s.amount;

      if (!itemMap[s.item]) {
        itemMap[s.item] = { name: s.item, qty: 0, unit: s.unit, revenue: 0 };
      }
      itemMap[s.item].qty += s.qty;
      itemMap[s.item].revenue += s.amount;
    });

    const topItems = Object.values(itemMap).sort(function (a, b) {
      return b.revenue - a.revenue || b.qty - a.qty;
    });

    const totalExpenses = todayExpenses.reduce(function (sum, e) { return sum + e.amount; }, 0);
    const customerCollected = todayPayments
      .filter(function (p) { return p.kind === 'customer'; })
      .reduce(function (sum, p) { return sum + p.amount; }, 0);
    const supplierPaid = todayPayments
      .filter(function (p) { return p.kind === 'supplier'; })
      .reduce(function (sum, p) { return sum + p.amount; }, 0);

    const lowStock = state.inventory.filter(function (item) {
      return item.stock <= item.minStock;
    }).sort(function (a, b) {
      return a.stock - b.stock;
    });

    const activeUdhaar = state.customers.filter(function (c) {
      return c.balance > 0;
    }).sort(function (a, b) {
      return b.balance - a.balance;
    });

    const totalUdhaar = activeUdhaar.reduce(function (sum, c) { return sum + c.balance; }, 0);
    const totalSupplierDue = state.suppliers.reduce(function (sum, s) { return sum + s.balance; }, 0);

    return {
      today: today,
      salesCount: todaySales.length,
      totalSales: totalSales,
      cashSales: cashSales,
      upiSales: upiSales,
      udhaarSales: udhaarSales,
      totalExpenses: totalExpenses,
      customerCollected: customerCollected,
      supplierPaid: supplierPaid,
      topItems: topItems,
      lowStock: lowStock,
      activeUdhaar: activeUdhaar,
      totalUdhaar: totalUdhaar,
      totalSupplierDue: totalSupplierDue
    };
  }

  global.DukaanStore = {
    getState: getState,
    saveState: saveState,
    resetDemoData: resetDemoData,
    setSetting: setSetting,
    findInventoryItem: findInventoryItem,
    recordSale: recordSale,
    recordStockDelivery: recordStockDelivery,
    recordCustomerPayment: recordCustomerPayment,
    recordSupplierPayment: recordSupplierPayment,
    recordExpense: recordExpense,
    getTodaySummary: getTodaySummary
  };
})(window);
