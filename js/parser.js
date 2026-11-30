/**
 * Dukaan Dost — Smart Multilingual Kirana Voice & Text NLU Parser
 * Fast, deterministic, offline-capable parser for English, Hindi, Hinglish, and regional keywords.
 * Never guesses missing or low-confidence fields — asks one clear question at a time.
 */
(function (global) {
  'use strict';

  const WORD_NUMBERS = {
    // English
    zero: 0, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    fifteen: 15, twenty: 20, twentyfive: 25, thirty: 30, forty: 40,
    fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
    hundred: 100, thousand: 1000, half: 0.5, dozen: 12,
    // Romanized Hindi / Hinglish
    ek: 1, ik: 1, do: 2, teen: 3, tin: 3, chaar: 4, char: 4, paanch: 5, panch: 5,
    chhe: 6, chhah: 6, saat: 7, sat: 7, aath: 8, ath: 8, nau: 9, das: 10,
    gyarah: 11, barah: 12, pandrah: 15, bees: 20, bis: 20, pachees: 25,
    tees: 30, tis: 30, chalis: 40, chaalis: 40, pachas: 50, pachaas: 50,
    saath: 60, sattar: 70, assi: 80, nabbe: 90, sau: 100, hazaar: 1000, hajar: 1000,
    aadha: 0.5, adha: 0.5, dedh: 1.5, dhai: 2.5, paav: 0.25, darjan: 12,
    // Devanagari Hindi
    'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5,
    'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'बारह': 12,
    'पंद्रह': 15, 'बीस': 20, 'पच्चीस': 25, 'तीस': 30, 'चालीस': 40,
    'पचास': 50, 'साठ': 60, 'सत्तर': 70, 'अस्सी': 80, 'नब्बे': 90,
    'सौ': 100, 'हजार': 1000, 'आधा': 0.5, 'डेढ़': 1.5, 'ढाई': 2.5, 'दर्जन': 12
  };

  const UNITS = [
    'packets', 'packet', 'pkt', 'pkts', 'packs', 'pack', 'pudiya', 'पैकेट', 'प्याकेट', 'पॅकेट', 'প্যাকেট',
    'kgs', 'kg', 'kilos', 'kilo', 'किलो', 'কেজি',
    'grams', 'gram', 'gm', 'gms', 'g', 'ग्राम',
    'litres', 'litre', 'liters', 'liter', 'ltr', 'l', 'लीटर',
    'bottles', 'bottle', 'btl', 'बोतल',
    'pieces', 'piece', 'pcs', 'pc', 'nag', 'पीस', 'नग',
    'boxes', 'box', 'dabba', 'डब्बा',
    'bags', 'bag', 'bora', 'बोरी', 'बोरा',
    'dozens', 'dozen', 'darjan', 'दर्जन'
  ];

  const COMMON_ITEM_ALIASES = {
    'tea': 'Tea Packets', 'chai': 'Tea Packets', 'chay': 'Tea Packets', 'chai patti': 'Tea Packets',
    'tea packet': 'Tea Packets', 'tea packets': 'Tea Packets', 'चाय': 'Tea Packets', 'चाय पत्ती': 'Tea Packets',
    'sugar': 'Sugar', 'cheeni': 'Sugar', 'chini': 'Sugar', 'shakkar': 'Sugar', 'चीनी': 'Sugar', 'शक्कर': 'Sugar',
    'atta': 'Wheat Flour (Atta)', 'aata': 'Wheat Flour (Atta)', 'flour': 'Wheat Flour (Atta)', 'आटा': 'Wheat Flour (Atta)',
    'rice': 'Basmati Rice', 'chawal': 'Basmati Rice', 'chaawal': 'Basmati Rice', 'चावल': 'Basmati Rice',
    'oil': 'Cooking Oil', 'tel': 'Cooking Oil', 'cooking oil': 'Cooking Oil', 'तेल': 'Cooking Oil',
    'milk': 'Milk', 'doodh': 'Milk', 'dudh': 'Milk', 'दूध': 'Milk',
    'biscuit': 'Parle-G Biscuit', 'biscuits': 'Parle-G Biscuit', 'parle g': 'Parle-G Biscuit', 'parle-g': 'Parle-G Biscuit', 'बिस्कुट': 'Parle-G Biscuit',
    'dal': 'Toor Dal', 'daal': 'Toor Dal', 'toor dal': 'Toor Dal', 'दाल': 'Toor Dal',
    'soap': 'Bath Soap', 'sabun': 'Bath Soap', 'साबुन': 'Bath Soap',
    'salt': 'Salt', 'namak': 'Salt', 'नमक': 'Salt',
    'bread': 'Bread', 'ब्रेड': 'Bread',
    'eggs': 'Eggs', 'egg': 'Eggs', 'anda': 'Eggs', 'अंडा': 'Eggs',
    'butter': 'Butter', 'makkhan': 'Butter', 'मक्खन': 'Butter',
    'maggi': 'Maggi Noodles', 'noodles': 'Maggi Noodles', 'मैगी': 'Maggi Noodles',
    'surf': 'Detergent', 'detergent': 'Detergent', 'सर्फ': 'Detergent',
    'toothpaste': 'Toothpaste', 'colgate': 'Toothpaste', 'पेस्ट': 'Toothpaste'
  };

  /**
   * Normalize localized Indic numerals (Devanagari, Bengali, Gujarati, Gurmukhi, Odia, Tamil, Telugu, Kannada, Malayalam, Arabic-Indic) to ASCII 0-9.
   */
  function normalizeNumerals(text) {
    const offsets = [
      0x0966, // Devanagari ०-९
      0x09E6, // Bengali ০-৯
      0x0A66, // Gurmukhi ੦-੯
      0x0AE6, // Gujarati ૦-૯
      0x0B66, // Odia ୦-୯
      0x0BE6, // Tamil ௦-௯
      0x0C66, // Telugu ౦-౯
      0x0CE6, // Kannada ೦-೯
      0x0D66, // Malayalam ൦-൯
      0x0660, // Arabic-Indic ٠-٩
      0x06F0  // Extended Arabic-Indic (Urdu/Kashmiri/Sindhi) ۰-۹
    ];
    let out = String(text || '');
    offsets.forEach(function (base) {
      for (let d = 0; d <= 9; d++) {
        const ch = String.fromCharCode(base + d);
        if (out.indexOf(ch) !== -1) {
          out = out.split(ch).join(String(d));
        }
      }
    });
    return out;
  }

  function replaceWordNumbers(text) {
    // Replace word numbers carefully so names/items remain intact
    const tokens = text.split(/\s+/);
    return tokens.map(function (tok) {
      const clean = tok.replace(/[,।.!?]/g, '').toLowerCase();
      if (Object.prototype.hasOwnProperty.call(WORD_NUMBERS, clean)) {
        return String(WORD_NUMBERS[clean]);
      }
      return tok;
    }).join(' ');
  }

  function cleanText(raw) {
    return replaceWordNumbers(normalizeNumerals(raw))
      .replace(/₹/g, ' rupees ')
      .replace(/\brs\.?\b/gi, ' rupees ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isAffirmative(lower) {
    return /\b(yes|yeah|yep|correct|right|ok|okay|save|confirm|done|sure|haan|ha|han|ji|sahi|theek|thik|bilkul)\b/i.test(lower) ||
      /(हाँ|हां|जी|सही|ठीक|सेव|হ্যাঁ|ঠিক|हो|बरोबर|आहे|ஆம்|சரி|అవును|సరే|ಹೌದು|ಸರಿ|അതെ|ശരി|ਹਾਂ|ਸਹੀ|جی|درست)/.test(lower);
  }

  function isCancel(lower) {
    return /\b(cancel|stop|nevermind|never mind|abort|discard|no|nope|nahi|nah|naa|mat|radd|chhodo)\b/i.test(lower) ||
      /(नहीं|रद्द|मत|छोड़ो|ना|না|বাতিল|रद्द|வேண்டாம்|రద్దు|వద్దు|ಬೇಡ|വേണ്ട|ਰੱਦ|منسوخ)/.test(lower);
  }

  function detectPaymentMode(lower) {
    if (/\b(udhaar|udhar|udar|credit|baaki|baki|khata|later|debt|bakaya)\b/i.test(lower) ||
      /(उधार|बाकी|खाता|বাকি|ಉದ್ರಿ|கடன்|అప్పు|കടം|ਉਧਾਰ|ادھار|उधारी)/.test(lower)) {
      return 'udhaar';
    }
    if (/\b(upi|gpay|google pay|phonepe|paytm|online|qr|scan)\b/i.test(lower)) {
      return 'upi';
    }
    if (/\b(paid|cash|nagad|naqad|now|abhi|diya|diye|mila|mile|rokad)\b/i.test(lower) ||
      /(नकद|कैश|दिया|मिले|मिला|নগদ|रोख|ரொக்கம்|నగదు|ನಗದು|പണം|ਨਕਦ|نقد)/.test(lower)) {
      return 'cash';
    }
    return null;
  }

  function extractAmount(normalized) {
    // Prefer numbers explicitly tied to rupees / rs / for / ki / ka / ke / mein / me / @
    const explicitPatterns = [
      /(?:for|of|rupees?|rs|cost|price|amount|total|rs\.?|रुपये|रुपए|रुपैया|টকা|টাকা|रुपया|ರೂಪಾಯಿ|ரூபாய்|రూపాయలు|روپے)\s*(\d+(?:\.\d+)?)/i,
      /(\d+(?:\.\d+)?)\s*(?:rupees?|rs\.?|inr|rupaye|rupaya|रुपये|रुपए|रुपैया|টকা|টাকা|रुपया|રૂપિયા|ರೂಪಾಯಿ|ரூபாய்|రూపాయలు|روپے|रुपये)/i
    ];
    for (let i = 0; i < explicitPatterns.length; i++) {
      const m = normalized.match(explicitPatterns[i]);
      if (m) return Number(m[1]);
    }
    return null;
  }

  function extractQuantityAndUnit(normalized, amountValue) {
    const unitRegex = new RegExp('(\\d+(?:\\.\\d+)?)\\s*(' + UNITS.join('|') + ')\\b', 'i');
    const um = normalized.match(unitRegex);
    if (um) {
      return { qty: Number(um[1]), unit: normalizeUnit(um[2]) };
    }
    // Look for a standalone number that is NOT the price
    const allNums = normalized.match(/\b\d+(?:\.\d+)?\b/g) || [];
    for (let i = 0; i < allNums.length; i++) {
      const val = Number(allNums[i]);
      if (amountValue !== null && val === amountValue) continue;
      if (val > 0 && val <= 500) {
        return { qty: val, unit: null };
      }
    }
    return { qty: null, unit: null };
  }

  function normalizeUnit(u) {
    const s = String(u || '').toLowerCase();
    if (/^(pkt|pkts|pack|packs|packet|packets|pudiya|पैकेट|प्याकेट|पॅकेट|প্যাকেট)$/.test(s)) return 'packet';
    if (/^(kg|kgs|kilo|kilos|किलो|কেজি)$/.test(s)) return 'kg';
    if (/^(g|gm|gms|gram|grams|ग्राम)$/.test(s)) return 'gram';
    if (/^(l|ltr|liter|liters|litre|litres|लीटर)$/.test(s)) return 'litre';
    if (/^(btl|bottle|bottles|बोतल)$/.test(s)) return 'bottle';
    if (/^(pc|pcs|piece|pieces|nag|पीस|नग)$/.test(s)) return 'piece';
    if (/^(box|boxes|dabba|डब्बा)$/.test(s)) return 'box';
    if (/^(bag|bags|bora|बोरी|बोरा)$/.test(s)) return 'bag';
    if (/^(dozen|dozens|darjan|दर्जन)$/.test(s)) return 'dozen';
    return s || 'unit';
  }

  function extractItem(normalized, store) {
    const lower = normalized.toLowerCase();
    // 1. Check store inventory aliases & names (longest match first)
    const state = store.getState();
    let bestMatch = null;
    let bestLen = 0;

    state.inventory.forEach(function (inv) {
      const candidates = [inv.name].concat(inv.aliases || []);
      candidates.forEach(function (cand) {
        const cLow = cand.toLowerCase();
        if (lower.includes(cLow) && cLow.length > bestLen) {
          bestMatch = inv.name;
          bestLen = cLow.length;
        }
      });
    });
    if (bestMatch) return bestMatch;

    // 2. Check common item dictionary
    Object.keys(COMMON_ITEM_ALIASES).forEach(function (alias) {
      if (lower.includes(alias) && alias.length > bestLen) {
        bestMatch = COMMON_ITEM_ALIASES[alias];
        bestLen = alias.length;
      }
    });
    if (bestMatch) return bestMatch;

    // 3. Heuristic: words after unit or "of"
    const ofMatch = normalized.match(/(?:packets?|kgs?|kilos?|litres?|bottles?|pieces?|boxes?|bags?|of)\s+([a-zA-Z\u0900-\u097F-]{2,20})/i);
    if (ofMatch) {
      const candidate = ofMatch[1].trim();
      if (!/^(for|on|in|to|from|rupees|cash|upi|udhaar|credit)$/i.test(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  function extractCustomerName(rawOriginal, normalized, store) {
    const state = store.getState();
    const lower = normalized.toLowerCase();

    // 1. Known customer match first
    for (let i = 0; i < state.customers.length; i++) {
      const c = state.customers[i];
      if (lower.includes(c.name.toLowerCase())) {
        return c.name;
      }
    }

    // 2. Pattern: "<Name> took / bought / ne / paid / ko / from <Name> / <Name>'s udhaar"
    const patterns = [
      /^([A-Z\u0900-\u097F][a-zA-Z\u0900-\u097F]{1,18})\s+(?:took|bought|purchased|ordered|paid|gave|settled|returned|ne|ko|ने|को)\b/i,
      /(?:from|to|for|add to)\s+([A-Z][a-z]{1,18})(?:'s|’s)?\s*(?:udhaar|udhar|credit|account|khata)?/i,
      /([A-Z][a-z]{1,18})(?:'s|’s)\s+(?:udhaar|udhar|credit|account)/i
    ];
    const stopWords = new Set(['sold', 'sell', 'add', 'added', 'record', 'recorded', 'received', 'got', 'spent', 'paid', 'stock', 'today', 'two', 'one', 'three', 'four', 'five', 'ten', 'twenty', 'thirty', 'forty', 'fifty', 'cash', 'upi', 'udhaar', 'packet', 'packets', 'tea', 'sugar', 'milk', 'rice', 'oil', 'salt', 'dal', 'soap', 'shop', 'supplier']);

    for (let i = 0; i < patterns.length; i++) {
      const m = rawOriginal.match(patterns[i]);
      if (m && m[1]) {
        const w = m[1].trim();
        if (!stopWords.has(w.toLowerCase())) {
          return w.charAt(0).toUpperCase() + w.slice(1);
        }
      }
    }
    return null;
  }

  function extractSupplierName(rawOriginal, normalized, store) {
    const state = store.getState();
    const lower = normalized.toLowerCase();
    for (let i = 0; i < state.suppliers.length; i++) {
      const s = state.suppliers[i];
      const firstWord = s.name.split(' ')[0].toLowerCase();
      if (lower.includes(s.name.toLowerCase()) || lower.includes(firstWord)) {
        return s.name;
      }
    }
    const m = rawOriginal.match(/(?:to|from|supplier)\s+([A-Z][a-zA-Z]{2,20}(?:\s+[A-Z][a-zA-Z]{2,20})?)/);
    if (m && m[1]) return m[1].trim();
    return null;
  }

  function detectQueryIntent(lower) {
    if (/(what\s+sold\s+most|top\s+sell|best\s+sell|most\s+sold|sabse\s+zyada|zyada\s+bika|सबसे\s+ज्यादा)/i.test(lower)) {
      return 'query_top_selling';
    }
    if (/(running\s+low|low\s+stock|restock|out\s+of\s+stock|kya\s+kam\s+hai|khatam|कम\s+हो\s+रहा|स्टॉक\s+कम)/i.test(lower)) {
      return 'query_low_stock';
    }
    if (/(who\s+owes|owe\s+me|udhaar\s+list|pending\s+udhaar|kiska\s+udhaar|kis\s+ka\s+baaki|कितना\s+उधार|उधार\s+बाकी)/i.test(lower)) {
      return 'query_udhaar';
    }
    if (/(how\s+much\s+did\s+i\s+sell|today(?:'s)?\s+sale|daily\s+summary|today\s+summary|aaj\s+ka\s+hisab|kitni\s+bikri|आज\s+का\s+हिसाब|कितनी\s+बिक्री)/i.test(lower)) {
      return 'query_summary';
    }
    return null;
  }

  /**
   * Parse an incoming utterance given current pending conversation state.
   * Returns an action object describing what the assistant should ask, confirm, execute, or report.
   */
  function parseUtterance(rawText, options) {
    const opts = options || {};
    const store = opts.store || global.DukaanStore;
    const pending = opts.pending || null;
    const confidence = typeof opts.confidence === 'number' ? opts.confidence : 1.0;

    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      return { type: 'uncertain', heard: '', reason: 'empty' };
    }

    // Never guess when speech recognition confidence is very low
    if (confidence < 0.52) {
      return { type: 'uncertain', heard: trimmed, reason: 'low_confidence' };
    }

    const normalized = cleanText(trimmed);
    const lower = normalized.toLowerCase();

    // 1. Handle active confirmation state ("Is that correct?")
    if (pending && pending.stage === 'confirm') {
      if (isCancel(lower)) {
        return { type: 'cancel_pending' };
      }
      if (isAffirmative(lower)) {
        return { type: 'confirm_pending' };
      }
      // Check inline edits like "change quantity to three", "change price to 50", "make it paid", "make it udhaar"
      const updated = Object.assign({}, pending.draft);
      let edited = false;

      if (/(?:quantity|qty|packet|packets|kg|kilo|piece|pieces|मात्रा)/i.test(lower) || /\b(?:to|karo|change)\s+(\d+)/i.test(lower)) {
        const qInfo = extractQuantityAndUnit(normalized, null);
        if (qInfo.qty && !/(?:price|rupee|rs|amount|रुपये)/i.test(lower)) {
          updated.qty = qInfo.qty;
          edited = true;
        }
      }
      if (/(?:price|amount|rupee|rs|cost|रुपये|कीमत)/i.test(lower)) {
        const amt = extractAmount(normalized) || (function () {
          const m = normalized.match(/\b(\d+(?:\.\d+)?)\b/);
          return m ? Number(m[1]) : null;
        })();
        if (amt !== null) {
          updated.amount = amt;
          edited = true;
        }
      }
      const newMode = detectPaymentMode(lower);
      if (newMode) {
        updated.mode = newMode;
        edited = true;
      }
      const newCustomer = extractCustomerName(trimmed, normalized, store);
      if (newCustomer && /(?:customer|name|to|for|ravi|suresh|mohan|sunita)/i.test(lower)) {
        updated.customer = newCustomer;
        edited = true;
      }

      if (edited) {
        return { type: 'update_draft', draft: updated };
      }

      return { type: 'uncertain', heard: trimmed, reason: 'confirm_unclear', keepPending: true };
    }

    // 2. Handle active single-question clarification state
    if (pending && pending.stage === 'clarify') {
      if (isCancel(lower)) {
        return { type: 'cancel_pending' };
      }
      const draft = Object.assign({}, pending.draft);
      const missingField = pending.missingField;

      if (missingField === 'mode') {
        const mode = detectPaymentMode(lower);
        if (mode) {
          draft.mode = mode;
          return { type: 'advance_draft', draft: draft };
        }
      } else if (missingField === 'amount') {
        const amt = extractAmount(normalized) || (function () {
          const m = normalized.match(/\b(\d+(?:\.\d+)?)\b/);
          return m ? Number(m[1]) : null;
        })();
        if (amt && amt > 0) {
          draft.amount = amt;
          return { type: 'advance_draft', draft: draft };
        }
      } else if (missingField === 'item') {
        const item = extractItem(normalized, store) || (trimmed.length >= 2 && trimmed.length <= 28 ? trimmed : null);
        if (item) {
          draft.item = item;
          return { type: 'advance_draft', draft: draft };
        }
      } else if (missingField === 'customer') {
        const cust = extractCustomerName(trimmed, normalized, store) || (trimmed.length >= 2 && trimmed.length <= 24 ? trimmed : null);
        if (cust) {
          draft.customer = cust;
          return { type: 'advance_draft', draft: draft };
        }
      } else if (missingField === 'supplier') {
        const sup = extractSupplierName(trimmed, normalized, store) || (trimmed.length >= 2 && trimmed.length <= 28 ? trimmed : null);
        if (sup) {
          draft.supplier = sup;
          return { type: 'advance_draft', draft: draft };
        }
      }

      return { type: 'uncertain', heard: trimmed, reason: 'clarify_unclear', keepPending: true };
    }

    // 3. Check business questions first
    const queryIntent = detectQueryIntent(lower);
    if (queryIntent) {
      return { type: 'query', intent: queryIntent };
    }

    // 4. Parse transactional intents
    const amount = extractAmount(normalized);
    const qtyInfo = extractQuantityAndUnit(normalized, amount);
    const item = extractItem(normalized, store);
    const mode = detectPaymentMode(lower);
    const customer = extractCustomerName(trimmed, normalized, store);
    const supplier = extractSupplierName(trimmed, normalized, store);

    // 4a. Supplier payment
    if (/(?:supplier|wholesaler|distributor|dealer|सप्लायर)/i.test(lower) && /(?:paid|pay|gave|diya|payment|दिया|भुगतान)/i.test(lower)) {
      return {
        type: 'advance_draft',
        draft: {
          intent: 'supplier_payment',
          supplier: supplier || null,
          amount: amount || (qtyInfo.qty && !item ? qtyInfo.qty : null)
        }
      };
    }

    // 4b. Stock delivery
    if (/(?:stock|delivery|delivered|restock|received|arrived|came\s+in|स्टॉक|माल\s+आया|डिलीवरी)/i.test(lower) &&
      !/(?:running\s+low|low\s+stock)/i.test(lower)) {
      return {
        type: 'advance_draft',
        draft: {
          intent: 'stock_delivery',
          item: item,
          qty: qtyInfo.qty || 1,
          unit: qtyInfo.unit || (item && store.findInventoryItem(item) ? store.findInventoryItem(item).unit : 'unit'),
          amount: amount,
          supplier: supplier,
          mode: mode || 'paid'
        }
      };
    }

    // 4c. Expense
    if (/(?:expense|spent|kharch|kharcha|bill|rent|electricity|transport|खर्च|बिजली|किराया)/i.test(lower)) {
      const noteMatch = trimmed.replace(/\d+/g, '').replace(/\b(spent|expense|rupees?|rs|for|on|kharch|kharcha)\b/gi, '').trim();
      return {
        type: 'advance_draft',
        draft: {
          intent: 'expense',
          item: item || (noteMatch.length >= 2 ? noteMatch : 'Shop Expense'),
          amount: amount || qtyInfo.qty
        }
      };
    }

    // 4d. Customer payment (settling udhaar — e.g. "Ravi paid 100 rupees" or "Ravi returned 50 udhaar", without an item)
    const isPaymentVerb = /(?:paid|gave|settled|returned|deposited|cleared|diya|diye|wapas|jama|दिए|दिया|जमा|वापस)/i.test(lower);
    const isSaleVerb = /(?:took|bought|sold|sale|taken|liya|liye|li|becha|खरीदा|लिया|ली|बेचा)/i.test(lower);
    if (isPaymentVerb && !isSaleVerb && !item) {
      return {
        type: 'advance_draft',
        draft: {
          intent: 'customer_payment',
          customer: customer,
          amount: amount || qtyInfo.qty
        }
      };
    }

    // 4e. Sale (explicit sale OR has item + price/qty)
    if (isSaleVerb || item || (amount && (customer || mode))) {
      // Fallback: if amount is null but there's an unlabelled number and item is known with price? No — NEVER guess price! Ask!
      const inv = item ? store.findInventoryItem(item) : null;
      return {
        type: 'advance_draft',
        draft: {
          intent: 'sale',
          customer: customer || '',
          item: item,
          qty: qtyInfo.qty || 1,
          unit: qtyInfo.unit || (inv ? inv.unit : 'packet'),
          amount: amount,
          mode: mode // keep null if unclear so we ask "Was that paid now or added to udhaar?"
        }
      };
    }

    // 5. Nothing clear matched — never guess!
    return { type: 'uncertain', heard: trimmed, reason: 'unrecognized' };
  }

  /**
   * Inspect a draft and return either the next single question to ask,
   * or mark it ready for confirmation readback.
   */
  function evaluateDraft(draft) {
    if (draft.intent === 'sale') {
      if (!draft.item) return { ready: false, missingField: 'item' };
      if (!draft.amount || draft.amount <= 0) return { ready: false, missingField: 'amount' };
      if (!draft.mode) return { ready: false, missingField: 'mode' };
      if (draft.mode === 'udhaar' && !draft.customer) return { ready: false, missingField: 'customer' };
      return { ready: true };
    }
    if (draft.intent === 'stock_delivery') {
      if (!draft.item) return { ready: false, missingField: 'item' };
      return { ready: true };
    }
    if (draft.intent === 'customer_payment') {
      if (!draft.customer) return { ready: false, missingField: 'customer' };
      if (!draft.amount || draft.amount <= 0) return { ready: false, missingField: 'amount' };
      return { ready: true };
    }
    if (draft.intent === 'supplier_payment') {
      if (!draft.supplier) return { ready: false, missingField: 'supplier' };
      if (!draft.amount || draft.amount <= 0) return { ready: false, missingField: 'amount' };
      return { ready: true };
    }
    if (draft.intent === 'expense') {
      if (!draft.amount || draft.amount <= 0) return { ready: false, missingField: 'amount' };
      return { ready: true };
    }
    return { ready: false, missingField: 'item' };
  }

  global.DukaanParser = {
    parseUtterance: parseUtterance,
    evaluateDraft: evaluateDraft,
    normalizeNumerals: normalizeNumerals
  };
})(window);
