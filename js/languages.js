/**
 * Dukaan Dost — Extensible 23-Language Registry (22 Scheduled Indian Languages + English/Hinglish)
 * Includes honest Speech Recognition provider capability flags, RTL support for Urdu,
 * native scripts, currency words, and localized UI templates.
 */
(function (global) {
  'use strict';

  const DEFAULT_UI_EN = {
    appName: 'Dukaan Dost',
    tagline: 'Your Smart Shop Assistant – Speak, Manage, Grow.',
    offlineReady: 'Online • Synced',
    offlineMode: 'Offline Mode • Local Queue',
    tapToSpeak: 'Tap to Speak',
    listening: 'Listening… Speak clearly',
    replayVoice: 'Replay',
    pauseVoice: 'Pause',
    resumeVoice: 'Resume',
    stopVoice: 'Stop',
    typePlaceholder: 'Noisy shop or prefer typing? Type command here…',
    send: 'Send',
    actionSale: 'Record Sale',
    actionSaleSub: 'Cash, UPI or Udhaar',
    actionStock: 'Update Stock',
    actionStockSub: 'Deliveries & levels',
    actionUdhaar: 'Customer Credit',
    actionUdhaarSub: 'Udhaar & payments',
    actionSummary: 'Daily Summary',
    actionSummarySub: 'Sales, profit & alerts',
    btnConfirm: 'Confirm & Save',
    btnEdit: 'Edit',
    btnCancel: 'Cancel',
    greeting: 'Namaste! Tap the microphone and tell me a sale, stock update, udhaar payment, or ask a business question.',
    navDashboard: 'Dashboard',
    navVoice: 'Voice AI',
    navSales: 'Record Sale',
    navInventory: 'Inventory',
    navCustomers: 'Customers',
    navUdhaar: 'Udhaar',
    navSuppliers: 'Suppliers',
    navExpenses: 'Expenses',
    navAnalytics: 'Analytics',
    navSummary: 'Summary',
    navHistory: 'History',
    navLang: 'Languages',
    navVoiceSet: 'Voice Settings',
    navDbAdmin: 'DB Admin',
    navAuth: 'Account',
    replyCancelled: 'Cancelled. Nothing was saved.',
    replySavedOffline: 'Saved in offline IndexedDB queue. Will ask to sync when internet returns.',
    replySaveError: 'Could not save: {error}',
    replyUnclear: 'I did not understand clearly. Please repeat or tap an option.',
    replyNoSpeech: 'I did not hear anything. Tap the mic and try again.',
    replyMicError: 'Microphone error ({error}). You can type your command below.',
    replyAskCustomer: 'Which customer took this on udhaar?'
  };

  const DEFAULT_UI_HI = {
    appName: 'दुकान दोस्त',
    tagline: 'आपका स्मार्ट दुकान सहायक – बोलें, संभालें, आगे बढ़ें।',
    offlineReady: 'ऑनलाइन • सिंक',
    offlineMode: 'ऑफलाइन मोड • लोकल कतार',
    tapToSpeak: 'बोलने के लिए दबाएं',
    listening: 'सुन रहा हूँ… साफ बोलें',
    replayVoice: 'फिर से सुनें',
    pauseVoice: 'रोकें',
    resumeVoice: 'जारी रखें',
    stopVoice: 'बंद करें',
    typePlaceholder: 'शोर है? यहाँ लिखें (जैसे: रवि ने 40 रुपये की दो चाय ली)…',
    send: 'भेजें',
    actionSale: 'बिक्री लिखें',
    actionSaleSub: 'नकद, UPI या उधार',
    actionStock: 'स्टॉक अपडेट',
    actionStockSub: 'नया माल और स्टॉक',
    actionUdhaar: 'ग्राहक उधार',
    actionUdhaarSub: 'उधार और वसूली',
    actionSummary: 'आज का हिसाब',
    actionSummarySub: 'बिक्री, लाभ और अलर्ट',
    btnConfirm: 'सही है — सेव करें',
    btnEdit: 'बदलें',
    btnCancel: 'रद्द करें',
    greeting: 'नमस्ते! माइक दबाएं और बिक्री, स्टॉक, उधार या आज का हिसाब बोलें।',
    navDashboard: 'डैशबोर्ड',
    navVoice: 'वॉइस AI',
    navSales: 'बिक्री',
    navInventory: 'इन्वेंटरी',
    navCustomers: 'ग्राहक',
    navUdhaar: 'उधार',
    navSuppliers: 'सप्लायर',
    navExpenses: 'खर्च',
    navAnalytics: 'एनालिटिक्स',
    navSummary: 'दैनिक सार',
    navHistory: 'इतिहास',
    navLang: 'भाषाएं',
    navVoiceSet: 'आवाज़ सेटिंग्स',
    navDbAdmin: 'डेटाबेस एडमिन',
    navAuth: 'खाता',
    replyCancelled: 'रद्द कर दिया गया। कुछ भी सेव नहीं हुआ।',
    replySavedOffline: 'ऑफलाइन कतार में सेव हो गया। इंटरनेट आने पर सिंक होगा।',
    replySaveError: 'सेव नहीं हो सका: {error}',
    replyUnclear: 'साफ समझ नहीं आया। कृपया दोबारा बोलें या लिखें।',
    replyNoSpeech: 'कुछ सुनाई नहीं दिया। माइक दबाकर फिर से बोलें।',
    replyMicError: 'माइक में समस्या ({error})। आप नीचे लिख भी सकते हैं।',
    replyAskCustomer: 'किस ग्राहक के नाम उधार लिखूं?'
  };

  /**
   * asrSupported: true only where Web Speech API providers commonly support the locale;
   * false for languages where browser STT providers generally do not support recognition,
   * so we honestly notify the user and enable text/fallback cleanly.
   */
  const LANGUAGES = [
    {
      code: 'en-IN', name: 'English', nativeName: 'English (India / Hinglish)',
      speechLang: 'en-IN', fallbackSpeechLangs: ['en-GB', 'en-US'], asrSupported: true, rtl: false,
      currencyWord: 'rupees', sampleVoice: 'Ravi took two tea packets for 40 rupees on udhaar.',
      ui: DEFAULT_UI_EN
    },
    {
      code: 'hi-IN', name: 'Hindi', nativeName: 'हिन्दी',
      speechLang: 'hi-IN', fallbackSpeechLangs: ['en-IN'], asrSupported: true, rtl: false,
      currencyWord: 'रुपये', sampleVoice: 'रवि ने 40 रुपये के दो चाय पैकेट उधार लिए।',
      ui: DEFAULT_UI_HI
    },
    {
      code: 'as-IN', name: 'Assamese', nativeName: 'অসমীয়া',
      speechLang: 'as-IN', fallbackSpeechLangs: ['bn-IN', 'hi-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'টকা', sampleVoice: 'ৰবিয়ে ৪০ টকাৰ দুপেকেট চাহপাত বাকীত লৈছে।',
      ui: { tapToSpeak: 'ক’বলৈ টিপক', actionSale: 'বিক্ৰী লিখক', actionStock: 'ষ্টক আপডেট', actionUdhaar: 'গ্ৰাহকৰ বাকী', actionSummary: 'আজিৰ হিচাপ', replayVoice: 'আকৌ শুনক', btnConfirm: 'নিশ্চিত কৰি ছেভ কৰক', greeting: 'নমস্কাৰ! বিক্ৰী, ষ্টক বা বাকীৰ হিচাপ কওক।' }
    },
    {
      code: 'bn-IN', name: 'Bengali (Bangla)', nativeName: 'বাংলা',
      speechLang: 'bn-IN', fallbackSpeechLangs: ['bn-BD', 'hi-IN', 'en-IN'], asrSupported: true, rtl: false,
      currencyWord: 'টাকা', sampleVoice: 'রবি ৪০ টাকার দুই প্যাকেট চা বাকিতে নিয়েছে।',
      ui: { tapToSpeak: 'বলতে ট্যাপ করুন', actionSale: 'বিক্রি লিখুন', actionStock: 'স্টক আপডেট', actionUdhaar: 'ক্রেতার বাকি', actionSummary: 'আজকের হিসাব', replayVoice: 'আবার শুনুন', btnConfirm: 'ঠিক আছে — সেভ করুন', greeting: 'নমস্কার! বিক্রি, স্টক বা বাকি হিসাব বলুন।' }
    },
    {
      code: 'brx-IN', name: 'Bodo', nativeName: 'बड़ो',
      speechLang: 'brx-IN', fallbackSpeechLangs: ['hi-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'रां', sampleVoice: 'रबिया 40 रांनि नै पेकेट साहा बाकियाव लादों।',
      ui: { tapToSpeak: 'बुंनो थु', actionSale: 'फाननाय लिर', actionStock: 'स्टक आपडेट', actionUdhaar: 'बाकि हिसाब', actionSummary: 'दिनैनि हिसाब', replayVoice: 'फिन खोनासं', greeting: 'खुलुमबाय! माइक थुना फाननाय एबा हिसाब बुं।' }
    },
    {
      code: 'doi-IN', name: 'Dogri', nativeName: 'डोगरी',
      speechLang: 'doi-IN', fallbackSpeechLangs: ['hi-IN', 'pa-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'रुपए', sampleVoice: 'रवि ने 40 रुपए दी दो चाय पत्ती उधार लैती।',
      ui: { tapToSpeak: 'बोलने लेई दबाओ', actionSale: 'बिक्री लिखो', actionStock: 'स्टॉक अपडेट', actionUdhaar: 'ग्राहक उधार', actionSummary: 'अज्ज दा हिसाब', replayVoice: 'फेर सुनो', greeting: 'नमस्ते! बिक्री, स्टॉक जां उधार दस्सो।' }
    },
    {
      code: 'gu-IN', name: 'Gujarati', nativeName: 'ગુજરાતી',
      speechLang: 'gu-IN', fallbackSpeechLangs: ['hi-IN', 'en-IN'], asrSupported: true, rtl: false,
      currencyWord: 'રૂપિયા', sampleVoice: 'રવિએ 40 રૂપિયાની બે ચાની પત્તી ઉધાર લીધી.',
      ui: { tapToSpeak: 'બોલવા માટે દબાવો', actionSale: 'વેચાણ લખો', actionStock: 'સ્ટોક અપડેટ', actionUdhaar: 'ગ્રાહક ઉધાર', actionSummary: 'આજનો હિસાબ', replayVoice: 'ફરી સાંભળો', btnConfirm: 'સાચું — સેવ કરો', greeting: 'નમસ્તે! વેચાણ, સ્ટોક અથવા ઉધાર બોલો.' }
    },
    {
      code: 'kn-IN', name: 'Kannada', nativeName: 'ಕನ್ನಡ',
      speechLang: 'kn-IN', fallbackSpeechLangs: ['en-IN', 'hi-IN'], asrSupported: true, rtl: false,
      currencyWord: 'ರೂಪಾಯಿ', sampleVoice: 'ರವಿ 40 ರೂಪಾಯಿಗೆ ಎರಡು ಟೀ ಪ್ಯಾಕೆಟ್ ಉದ್ರಿ ತಗೊಂಡ್ರು.',
      ui: { tapToSpeak: 'ಮಾತನಾಡಲು ಒತ್ತಿರಿ', actionSale: 'ಮಾರಾಟ ಬರೆಯಿರಿ', actionStock: 'ಸ್ಟಾಕ್ ಅಪ್‌ಡೇಟ್', actionUdhaar: 'ಗ್ರಾಹಕರ ಉದ್ರಿ', actionSummary: 'ಇಂದಿನ ಲೆಕ್ಕ', replayVoice: 'ಮತ್ತೆ ಕೇಳಿ', btnConfirm: 'ಸರಿ — ಸೇವ್ ಮಾಡಿ', greeting: 'ನಮಸ್ಕಾರ! ಮಾರಾಟ, ಸ್ಟಾಕ್ ಅಥವಾ ಉದ್ರಿ ಹೇಳಿ.' }
    },
    {
      code: 'ks-IN', name: 'Kashmiri', nativeName: 'कॉशुर / کٲشُر',
      speechLang: 'ks-IN', fallbackSpeechLangs: ['ur-IN', 'hi-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'روپے', sampleVoice: 'रवि ह्युक 40 रुपयन हुन्द ज़ह चाय पैकेट उधार।',
      ui: { tapToSpeak: 'बोलने खातिर दबायिव', actionSale: 'बिक्री लिखिव', actionStock: 'स्टॉक अपडेट', actionUdhaar: 'ग्राहक उधार', actionSummary: 'अज़ुक हिसाब', replayVoice: 'दोबारह बोज़िव', greeting: 'आदाब! बिक्री, स्टॉक या अज़ुक हिसाब वोनिव।' }
    },
    {
      code: 'kok-IN', name: 'Konkani', nativeName: 'कोंकणी',
      speechLang: 'kok-IN', fallbackSpeechLangs: ['mr-IN', 'hi-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'रुपया', sampleVoice: 'रवीन 40 रुपयांची दोन च्या पाकीट उधार व्हेली.',
      ui: { tapToSpeak: 'उलोवपाक दाबात', actionSale: 'विक्री बरयात', actionStock: 'स्टॉक अपडेट', actionUdhaar: 'गिरायक उधार', actionSummary: 'आयचो हिशोब', replayVoice: 'परत आयकात', greeting: 'नमस्कार! विक्री, स्टॉक वा उधार सांगात.' }
    },
    {
      code: 'mai-IN', name: 'Maithili', nativeName: 'मैथिली',
      speechLang: 'mai-IN', fallbackSpeechLangs: ['hi-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'रुपैया', sampleVoice: 'रवि 40 रुपैया के दू पैकेट चाय उधार लेलनि।',
      ui: { tapToSpeak: 'बोलबाक लेल दबाउ', actionSale: 'बिक्री लिखू', actionStock: 'स्टॉक अपडेट', actionUdhaar: 'ग्राहक उधार', actionSummary: 'आजुक हिसाब', replayVoice: 'फेर सँ सुनू', greeting: 'प्रणाम! बिक्री, स्टॉक आ उधार कहू।' }
    },
    {
      code: 'ml-IN', name: 'Malayalam', nativeName: 'മലയാളം',
      speechLang: 'ml-IN', fallbackSpeechLangs: ['en-IN', 'hi-IN'], asrSupported: true, rtl: false,
      currencyWord: 'രൂപ', sampleVoice: 'രവി 40 രൂപയ്ക്ക് രണ്ട് പാക്കറ്റ് ചായ കടമായി വാങ്ങി.',
      ui: { tapToSpeak: 'സംസാരിക്കാൻ തൊടുക', actionSale: 'വിൽപ്പന എഴുതുക', actionStock: 'സ്റ്റോക്ക് അപ്ഡേറ്റ്', actionUdhaar: 'കടം കണക്ക്', actionSummary: 'ഇന്നത്തെ കണക്ക്', replayVoice: 'വീണ്ടും കേൾക്കുക', btnConfirm: 'ശരി — സേവ് ചെയ്യുക', greeting: 'നമസ്കാരം! വിൽപ്പന, സ്റ്റോക്ക് അല്ലെങ്കിൽ കണക്ക് പറയൂ.' }
    },
    {
      code: 'mni-IN', name: 'Manipuri (Meitei)', nativeName: 'ꯃꯩꯇꯩꯂꯣꯟ',
      speechLang: 'mni-IN', fallbackSpeechLangs: ['bn-IN', 'hi-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'লুপা', sampleVoice: 'রবিনা লুপা 40গী চা পেকেট অনি বাও লৌরে।',
      ui: { tapToSpeak: 'ৱা ঙাংনবা নম্বিয়ু', actionSale: 'য়োনবা ইবা', actionStock: 'স্টোক অপদেত', actionUdhaar: 'বাও হিসাব', actionSummary: 'ঙসিগী হিসাব', replayVoice: 'হন্না তাবিয়ু', greeting: 'খুরুমজরি! য়োনবা, স্টোক নত্রগা হিসাব হায়বিয়ু।' }
    },
    {
      code: 'mr-IN', name: 'Marathi', nativeName: 'मराठी',
      speechLang: 'mr-IN', fallbackSpeechLangs: ['hi-IN', 'en-IN'], asrSupported: true, rtl: false,
      currencyWord: 'रुपये', sampleVoice: 'रवीने 40 रुपयांची दोन चहाची पाकिटे उधार घेतली.',
      ui: { tapToSpeak: 'बोलण्यासाठी दाबा', actionSale: 'विक्री नोंदवा', actionStock: 'स्टॉक अपडेट', actionUdhaar: 'ग्राहक उधार', actionSummary: 'आजचा हिशोब', replayVoice: 'पुन्हा ऐका', btnConfirm: 'बरोबर — सेव्ह करा', greeting: 'नमस्कार! विक्री, स्टॉक किंवा उधार सांगा.' }
    },
    {
      code: 'ne-IN', name: 'Nepali', nativeName: 'नेपाली',
      speechLang: 'ne-NP', fallbackSpeechLangs: ['hi-IN', 'en-IN'], asrSupported: true, rtl: false,
      currencyWord: 'रुपैयाँ', sampleVoice: 'रविले 40 रुपैयाँको दुई प्याकेट चिया उधारो लियो।',
      ui: { tapToSpeak: 'बोल्न थिच्नुहोस्', actionSale: 'बिक्री लेख्नुहोस्', actionStock: 'स्टक अपडेट', actionUdhaar: 'ग्राहक उधारो', actionSummary: 'आजको हिसाब', replayVoice: 'फेरि सुन्नुहोस्', greeting: 'नमस्ते! बिक्री, स्टक वा आजको हिसाब भन्नुहोस्।' }
    },
    {
      code: 'or-IN', name: 'Odia (Oriya)', nativeName: 'ଓଡ଼ିଆ',
      speechLang: 'or-IN', fallbackSpeechLangs: ['hi-IN', 'bn-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'ଟଙ୍କା', sampleVoice: 'ରବି 40 ଟଙ୍କାର ଦୁଇ ପ୍ୟାକେଟ୍ ଚାହା ବାକିରେ ନେଇଛି।',
      ui: { tapToSpeak: 'କହିବାକୁ ଟ୍ୟାପ୍ କରନ୍ତୁ', actionSale: 'ବିକ୍ରି ଲେଖନ୍ତୁ', actionStock: 'ଷ୍ଟକ୍ ଅପଡେଟ୍', actionUdhaar: 'ଗ୍ରାହକ ବାକି', actionSummary: 'ଆଜିର ହିସାବ', replayVoice: 'ପୁଣି ଶୁଣନ୍ତୁ', greeting: 'ନମସ୍କାର! ବିକ୍ରି, ଷ୍ଟକ୍ କିମ୍ବା ଆଜିର ହିସାବ କୁହନ୍ତୁ।' }
    },
    {
      code: 'pa-IN', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ',
      speechLang: 'pa-IN', fallbackSpeechLangs: ['hi-IN', 'en-IN'], asrSupported: true, rtl: false,
      currencyWord: 'ਰੁਪਏ', sampleVoice: 'ਰਵੀ ਨੇ 40 ਰੁਪਏ ਦੇ ਦੋ ਚਾਹ ਦੇ ਪੈਕੇਟ ਉਧਾਰ ਲਏ।',
      ui: { tapToSpeak: 'ਬੋਲਣ ਲਈ ਦਬਾਓ', actionSale: 'ਵਿਕਰੀ ਲਿਖੋ', actionStock: 'ਸਟਾਕ ਅੱਪਡੇਟ', actionUdhaar: 'ਗਾਹਕ ਉਧਾਰ', actionSummary: 'ਅੱਜ ਦਾ ਹਿਸਾਬ', replayVoice: 'ਦੁਬਾਰਾ ਸੁਣੋ', btnConfirm: 'ਸਹੀ ਹੈ — ਸੇਵ ਕਰੋ', greeting: 'ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ! ਵਿਕਰੀ, ਸਟਾਕ ਜਾਂ ਹਿਸਾਬ ਦੱਸੋ।' }
    },
    {
      code: 'sa-IN', name: 'Sanskrit', nativeName: 'संस्कृतम्',
      speechLang: 'sa-IN', fallbackSpeechLangs: ['hi-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'रूप्यकाणि', sampleVoice: 'रविः 40 रूप्यकाणां द्वे चायपुटिके ऋणतः गृहीतवान्।',
      ui: { tapToSpeak: 'वक्तुं स्पृशतु', actionSale: 'विक्रयं लिखतु', actionStock: 'संग्रहः अद्यतनम्', actionUdhaar: 'ग्राहक-ऋणम्', actionSummary: 'अद्यतनं सारम्', replayVoice: 'पुनः शृणोतु', greeting: 'नमस्कारः! विक्रयं संग्रहं ऋणं वा वदतु।' }
    },
    {
      code: 'sat-IN', name: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ',
      speechLang: 'sat-IN', fallbackSpeechLangs: ['hi-IN', 'bn-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'ᱴᱟᱠᱟ', sampleVoice: 'ᱨᱟᱹᱵᱤ 40 ᱴᱟᱠᱟ ᱨᱮᱱᱟᱜ ᱵᱟᱨᱭᱟ ᱪᱟ ᱯᱮᱠᱮᱴ ᱩᱫᱷᱟᱹᱨ ᱛᱮ ᱤᱫᱤ ᱠᱮᱫᱟ।',
      ui: { tapToSpeak: 'ᱨᱚᱲ ᱞᱟᱹᱜᱤᱫ ᱚᱛᱟᱭ ᱢᱮ', actionSale: 'ᱟᱹᱠᱷᱨᱤᱧ ᱚᱞ', actionStock: 'ᱥᱴᱚᱠ ᱟᱯᱰᱮᱴ', actionUdhaar: 'ᱩᱫᱷᱟᱹᱨ ᱦᱤᱥᱟᱹᱵᱽ', actionSummary: 'ᱛᱮᱦᱮᱧᱟᱜ ᱦᱤᱥᱟᱹᱵᱽ', replayVoice: 'ᱟᱨᱦᱚᱸ ᱟᱸᱡᱚᱢ ᱢᱮ', greeting: 'ᱡᱚᱦᱟᱨ! ᱟᱹᱠᱷᱨᱤᱧ ᱥᱮ ᱦᱤᱥᱟᱹᱵᱽ ᱞᱟᱹᱭ ᱢᱮ।' }
    },
    {
      code: 'sd-IN', name: 'Sindhi', nativeName: 'سنڌي / सिन्धी',
      speechLang: 'sd-IN', fallbackSpeechLangs: ['hi-IN', 'ur-IN', 'en-IN'], asrSupported: false, rtl: false,
      currencyWord: 'رپيا', sampleVoice: 'روي چاليهن رپين جا ٻه چانهه جا پيڪيٽ اوڌر تي ورتا.',
      ui: { tapToSpeak: 'ڳالهائڻ لاءِ دٻايو', actionSale: 'وڪرو لکو', actionStock: 'اسٽاڪ اپڊيٽ', actionUdhaar: 'گراهڪ اوڌر', actionSummary: 'اڄ جو حساب', replayVoice: 'ٻيهر ٻڌو', greeting: 'سلام! وڪرو، اسٽاڪ يا حساب ٻڌايو.' }
    },
    {
      code: 'ta-IN', name: 'Tamil', nativeName: 'தமிழ்',
      speechLang: 'ta-IN', fallbackSpeechLangs: ['en-IN', 'hi-IN'], asrSupported: true, rtl: false,
      currencyWord: 'ரூபாய்', sampleVoice: 'ரவி 40 ரூபாய்க்கு இரண்டு டீ பாக்கெட் கடனில் வாங்கினார்.',
      ui: { tapToSpeak: 'பேச தட்டவும்', actionSale: 'விற்பனை எழுது', actionStock: 'ஸ்டாக் அப்டேட்', actionUdhaar: 'வாடிக்கையாளர் கடன்', actionSummary: 'இன்றைய கணக்கு', replayVoice: 'மீண்டும் கேள்', btnConfirm: 'சரி — சேமிக்கவும்', greeting: 'வணக்கம்! விற்பனை, ஸ்டாக் அல்லது கடன் சொல்லுங்கள்.' }
    },
    {
      code: 'te-IN', name: 'Telugu', nativeName: 'తెలుగు',
      speechLang: 'te-IN', fallbackSpeechLangs: ['en-IN', 'hi-IN'], asrSupported: true, rtl: false,
      currencyWord: 'రూపాయలు', sampleVoice: 'రవి 40 రూపాయలకు రెండు టీ ప్యాకెట్లు అప్పుగా తీసుకున్నాడు.',
      ui: { tapToSpeak: 'మాట్లాడటానికి నొక్కండి', actionSale: 'అమ్మకం రాయండి', actionStock: 'స్టాక్ అప్‌డేట్', actionUdhaar: 'ఖాతాదారు అప్పు', actionSummary: 'ఈరోజు లెక్క', replayVoice: 'మళ్ళీ వినండి', btnConfirm: 'సరైనది — సేవ్ చేయండి', greeting: 'నమస్కారం! అమ్మకం, స్టాక్ లేదా ఈరోజు లెక్క చెప్పండి.' }
    },
    {
      code: 'ur-IN', name: 'Urdu', nativeName: 'اردو',
      speechLang: 'ur-IN', fallbackSpeechLangs: ['hi-IN', 'en-IN'], asrSupported: true, rtl: true,
      currencyWord: 'روپے', sampleVoice: 'روی نے 40 روپے کی دو چائے کی پتی ادھار لی۔',
      ui: {
        appName: 'دکان دوست',
        tagline: 'آپ کا اسمارٹ دکان اسسٹنٹ – بولیں، سنبھالیں، بڑھیں۔',
        tapToSpeak: 'بولنے کے لیے دبائیں',
        listening: 'سن رہا ہوں… صاف بولیں',
        actionSale: 'فروخت لکھیں',
        actionSaleSub: 'نقد، UPI یا ادھار',
        actionStock: 'اسٹاک اپ ڈیٹ',
        actionStockSub: 'نیا مال اور اسٹاک',
        actionUdhaar: 'گاہک ادھار',
        actionUdhaarSub: 'ادھار اور وصولی',
        actionSummary: 'آج کا حساب',
        actionSummarySub: 'فروخت، منافع اور الرٹ',
        replayVoice: 'دوبارہ سنیں',
        pauseVoice: 'روکیں',
        resumeVoice: 'جاری رکھیں',
        stopVoice: 'بند کریں',
        btnConfirm: 'درست ہے — محفوظ کریں',
        btnEdit: 'تبدیل کریں',
        btnCancel: 'منسوخ کریں',
        typePlaceholder: 'شور ہے؟ یہاں لکھیں…',
        send: 'بھیجیں',
        navDashboard: 'ڈیش بورڈ',
        navVoice: 'وائس AI',
        navSales: 'فروخت',
        navInventory: 'اسٹاک',
        navCustomers: 'گاہک',
        navUdhaar: 'ادھار',
        navSuppliers: 'سپلائر',
        navExpenses: 'اخراجات',
        navAnalytics: 'تجزیہ',
        navSummary: 'آج کا خلاصہ',
        navHistory: 'تاریخچہ',
        navLang: 'زبانیں',
        navVoiceSet: 'آواز کی ترتیبات',
        navDbAdmin: 'ڈیٹا بیس',
        navAuth: 'اکاؤنٹ',
        greeting: 'السلام علیکم! مائیک دبا کر فروخت، اسٹاک، ادھار یا آج کا حساب پوچھیں۔'
      }
    }
  ];

  const TANGLISH_PROFILE = {
    code: 'tanglish',
    name: 'Tanglish',
    nativeName: 'Tanglish (தமிழ்-English)',
    speechLang: 'en-IN',
    fallbackSpeechLangs: ['ta-IN', 'en-IN'],
    asrSupported: true,
    rtl: false,
    currencyWord: 'rooba',
    sampleVoice: 'Inniki evlo sale aachu?',
    ui: Object.assign({}, DEFAULT_UI_EN, {
      tapToSpeak: 'Speak (Tamil / Tanglish)',
      greeting: 'Vanakkam! Tamil, English illa Tanglish-la pesunga — sale, stock, price illa kadan kelunga.'
    })
  };

  function getLanguage(code) {
    if (code === 'tanglish') return TANGLISH_PROFILE;
    return LANGUAGES.find(function (l) { return l.code === code; }) || LANGUAGES[0];
  }

  const EXTRA_REPLY_PACKS = {
    'as-IN': { replyCancelled: 'বাতিল কৰা হ’ল। একো সংৰক্ষণ কৰা নহ’ল।', replySavedOffline: 'অফলাইন শাৰীত সংৰক্ষিত হ’ল।', replySaveError: 'সংৰক্ষণ কৰিব পৰা নগ’ল: {error}', replyUnclear: 'মই স্পষ্টকৈ বুজি নাপালোঁ। অনুগ্ৰহ কৰি আকৌ কওক বা লিখক।', replyNoSpeech: 'একো শুনা নগ’ল। অনুগ্ৰহ কৰি আকৌ কওক।', replyMicError: 'মাইক্ৰফোনৰ ত্ৰুটি ({error})। তলত লিখক।', replyAskCustomer: 'কোন গ্ৰাহকৰ নামত বাকী লিখিম?' },
    'bn-IN': { replyCancelled: 'বাতিল করা হয়েছে। কোনো তথ্য সংরক্ষণ করা হয়নি।', replySavedOffline: 'অফলাইন সারিতে সংরক্ষিত হয়েছে।', replySaveError: 'সংরক্ষণ করা যায়নি: {error}', replyUnclear: 'আমি স্পষ্টভাবে বুঝতে পারিনি। অনুগ্রহ করে আবার বলুন বা লিখুন।', replyNoSpeech: 'কিছু শোনা যায়নি। অনুগ্রহ করে আবার বলুন।', replyMicError: 'মাইক্রোফোনের সমস্যা ({error})। নিচে টাইপ করুন।', replyAskCustomer: 'কোন ক্রেতার নামে বাকি লিখব?' },
    'brx-IN': { replyCancelled: 'दानगारबाय। जेबो सेभ खालामाखै।', replySavedOffline: 'अफलाइनआव सेभ जाबाय।', replySaveError: 'सेभ खालामनो हायाखै: {error}', replyUnclear: 'आं रोखा बुजियाखै। अननानै फिन बुं एबा लिर।', replyNoSpeech: 'जेबो खोनायाखै। फिन बुं।', replyMicError: 'माइक गोरोन्थि ({error})। गाहायाव लिर।', replyAskCustomer: 'बबे बायग्राया बाकियाव लादों?' },
    'doi-IN': { replyCancelled: 'रद्द करी दित्ता गेआ। कुछ वी सेव नेईं होआ।', replySavedOffline: 'ऑफलाइन कतार च सेव होई गेआ।', replySaveError: 'सेव नेईं होई सकेआ: {error}', replyUnclear: 'मिगी साफ समझ नेईं आया। दुबारा बोलो जां लिखो।', replyNoSpeech: 'कुछ नेईं सुनेआ। फेर कोशिश करो।', replyMicError: 'माइक च खराबी ({error})। हेठ लिखो।', replyAskCustomer: 'कुस ग्राहक दे नां उधार लिखना ऐ?' },
    'gu-IN': { replyCancelled: 'રદ કર્યું. કંઈ પણ સાચવ્યું નથી.', replySavedOffline: 'ઓફલાઇન કતારમાં સાચવ્યું છે.', replySaveError: 'સાચવી શકાયું નહીં: {error}', replyUnclear: 'મને સ્પષ્ટ સમજાયું નહીં. કૃપા કરીને ફરી બોલો અથવા લખો.', replyNoSpeech: 'કંઈ સંભળાયું નહીં. ફરીથી પ્રયાસ કરો.', replyMicError: 'માઇકમાં ભૂલ ({error}). નીચે ટાઇપ કરો.', replyAskCustomer: 'કયા ગ્રાહકના ખાતામાં ઉધાર લખું?' },
    'kn-IN': { replyCancelled: 'ರದ್ದುಮಾಡಲಾಗಿದೆ. ಏನನ್ನೂ ಸೇವ್ ಮಾಡಲಾಗಿಲ್ಲ.', replySavedOffline: 'ಆಫ್‌ಲೈನ್ ಸಾಲಿನಲ್ಲಿ ಸೇವ್ ಆಗಿದೆ.', replySaveError: 'ಸೇವ್ ಮಾಡಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ: {error}', replyUnclear: 'ಸ್ಪಷ್ಟವಾಗಿ ಅರ್ಥವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಹೇಳಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.', replyNoSpeech: 'ಏನೂ ಕೇಳಿಸಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಮಾತನಾಡಿ.', replyMicError: 'ಮೈಕ್ ದೋಷ ({error}). ಕೆಳಗೆ ಟೈಪ್ ಮಾಡಿ.', replyAskCustomer: 'ಯಾವ ಗ್ರಾಹಕರ ಹೆಸರಿನಲ್ಲಿ ಉದ್ರಿ ಬರೆಯಬೇಕು?' },
    'ks-IN': { replyCancelled: 'منسوخ گوव। کاंह ज़न सेव गयि न।', replySavedOffline: 'آف لائن منٛز محفوظ گوو।', replySaveError: 'محفوظ گوو نہ: {error}', replyUnclear: 'साफ समझ आव न। दोबारा वनिव या लिखिव।', replyNoSpeech: 'कांह बोज़नस आव न। दोबारा कोशिश करिव।', replyMicError: 'माइक त्रुटि ({error})। बुन लिखिव।', replyAskCustomer: 'क्युस ग्राहक सुंद नांव उधार लिखुन छु?' },
    'kok-IN': { replyCancelled: 'रद्द केलें. कांयच सेव्ह जालें ना.', replySavedOffline: 'ऑफलायन रांगेंत सेव्ह जालां.', replySaveError: 'सेव्ह करूंक जमलें ना: {error}', replyUnclear: 'स्पश्ट समजलें ना. उपकार करून परत सांगात वा बरयात.', replyNoSpeech: 'कांयच आयकूंक येवलें ना. परत सांगात.', replyMicError: 'मायक चूक ({error}). सकयल बरयात.', replyAskCustomer: 'खंयच्या गिरायकाचे नांवां उधार बरोवंचें?' },
    'mai-IN': { replyCancelled: 'रद्द कए देल गेल। किछु सेव नहि भेल।', replySavedOffline: 'ऑफलाइन कतार मे सेव भेल।', replySaveError: 'सेव नहि भेल: {error}', replyUnclear: 'स्पष्ट नहि बुझलहुँ। कृपया फेर सँ कहू वा लिखू।', replyNoSpeech: 'किछु नहि सुनलहुँ। फेर सँ बोलू।', replyMicError: 'माइक त्रुटि ({error})। नीचाँ लिखू।', replyAskCustomer: 'कोन ग्राहक केर नाम पर उधार लिखू?' },
    'ml-IN': { replyCancelled: 'റദ്ദാക്കി. ഒന്നും സേവ് ചെയ്തിട്ടില്ല.', replySavedOffline: 'ഓഫ്‌ലൈൻ ക്യൂവിൽ സേവ് ചെയ്തു.', replySaveError: 'സേവ് ചെയ്യാനായില്ല: {error}', replyUnclear: 'വ്യക്തമായി മനസ്സിലായില്ല. ദയവായി വീണ്ടും പറയൂ അല്ലെങ്കിൽ ടൈപ്പ് ചെയ്യൂ.', replyNoSpeech: 'ഒന്നും കേട്ടില്ല. ദയവായി വീണ്ടും സംസാരിക്കൂ.', replyMicError: 'മൈക്ക് പിശക് ({error}). താഴെ ടൈപ്പ് ചെയ്യൂ.', replyAskCustomer: 'ഏത് ഉപഭോക്താവിന്റെ പേരിലാണ് കടം എഴുതേണ്ടത്?' },
    'mni-IN': { replyCancelled: 'বাতিল তৌরে। করিমতা সেভ তৌদ্রে।', replySavedOffline: 'ওফলাইনদা সেভ তৌরে।', replySaveError: 'সেভ তৌবা ঙমদ্রে: {error}', replyUnclear: 'ময়েক শেংনা খঙদ্রে। চানবিদুনা অমুক হন্না হায়বিয়ু নত্রগা ইবিয়ু।', replyNoSpeech: 'করিমতা তাবা ফংদ্রে। অমুক হন্না ঙাংবিয়ু।', replyMicError: 'মাইক্কী অশোয়বা ({error})। মখাদা ইবিয়ু।', replyAskCustomer: 'করম্বা কস্তমরগী মিংদা বাও ইগদগে?' },
    'mr-IN': { replyCancelled: 'रद्द केले. काहीही सेव्ह झालेले नाही.', replySavedOffline: 'ऑफलाइन रांगेत सेव्ह झाले.', replySaveError: 'सेव्ह करता आले नाही: {error}', replyUnclear: 'स्पष्ट समजले नाही. कृपया पुन्हा सांगा किंवा टाइप करा.', replyNoSpeech: 'काहीही ऐकू आले नाही. पुन्हा बोला.', replyMicError: 'मायक्रोफोन त्रुटी ({error}). खाली टाइप करा.', replyAskCustomer: 'कोणत्या ग्राहकाच्या नावावर उधार लिहू?' },
    'ne-IN': { replyCancelled: 'रद्द गरियो। केही पनि सेभ भएन।', replySavedOffline: 'अफलाइन सूचीमा सेभ भयो।', replySaveError: 'सेभ गर्न सकिएन: {error}', replyUnclear: 'स्पष्ट बुझिएन। कृपया फेरि भन्नुहोस् वा टाइप गर्नुहोस्।', replyNoSpeech: 'केही सुनिएन। कृपया फेरि बोल्नुहोस्।', replyMicError: 'माइक त्रुटि ({error})। तल टाइप गर्नुहोस्।', replyAskCustomer: 'कुन ग्राहकको नाममा उधारो लेखौं?' },
    'or-IN': { replyCancelled: 'ବାତିଲ୍ କରାଗଲା। କିଛି ବି ସେଭ୍ ହୋଇନାହିଁ।', replySavedOffline: 'ଅଫଲାଇନ୍ ଧାଡ଼ିରେ ସେଭ୍ ହେଲା।', replySaveError: 'ସେଭ୍ ହୋଇପାରିଲା ନାହିଁ: {error}', replyUnclear: 'ମୁଁ ସ୍ପଷ୍ଟ ବୁଝିପାରିଲି ନାହିଁ। ଦୟାକରି ପୁଣି କୁହନ୍ତୁ ବା ଲେଖନ୍ତୁ।', replyNoSpeech: 'କିଛି ଶୁଣାଗଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।', replyMicError: 'ମାଇକ୍ ତ୍ରୁଟି ({error})। ତଳେ ଲେଖନ୍ତୁ।', replyAskCustomer: 'କେଉଁ ଗ୍ରାହକଙ୍କ ନାମରେ ବାକି ଲେଖିବି?' },
    'pa-IN': { replyCancelled: 'ਰੱਦ ਕਰ ਦਿੱਤਾ ਗਿਆ। ਕੁਝ ਵੀ ਸੇਵ ਨਹੀਂ ਹੋਇਆ।', replySavedOffline: 'ਔਫਲਾਈਨ ਕਤਾਰ ਵਿੱਚ ਸੇਵ ਹੋ ਗਿਆ।', replySaveError: 'ਸੇਵ ਨਹੀਂ ਹੋ ਸਕਿਆ: {error}', replyUnclear: 'ਸਾਫ਼ ਸਮਝ ਨਹੀਂ ਆਇਆ। ਕਿਰਪਾ ਕਰਕੇ ਦੁਬਾਰਾ ਬੋਲੋ ਜਾਂ ਲਿਖੋ।', replyNoSpeech: 'ਕੁਝ ਸੁਣਾਈ ਨਹੀਂ ਦਿੱਤਾ। ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ।', replyMicError: 'ਮਾਈਕ ਵਿੱਚ ਗਲਤੀ ({error})। ਹੇਠਾਂ ਲਿਖੋ।', replyAskCustomer: 'ਕਿਸ ਗਾਹਕ ਦੇ ਨਾਂ ਉਧਾਰ ਲਿਖਾਂ?' },
    'sa-IN': { replyCancelled: 'निरस्तम्। किमपि न रक्षितम्।', replySavedOffline: 'अन्तर्जाल-रहित-पङ्क्तौ रक्षितम्।', replySaveError: 'रक्षितुं न शक्तम्: {error}', replyUnclear: 'स्पष्टं न अवगतम्। कृपया पुनः वदतु वा लिखतु।', replyNoSpeech: 'किमपि न श्रुतम्। पुनः वदतु।', replyMicError: 'ध्वनिग्राहक-दोषः ({error})। अधः लिखतु।', replyAskCustomer: 'कस्य ग्राहकस्य नाम्नि ऋणं लिखामि?' },
    'sat-IN': { replyCancelled: 'ᱵᱟᱹᱛᱤᱞ ᱮᱱᱟ। ᱪᱮᱫ ᱦᱚᱸ ᱵᱟᱝ ᱥᱮᱵᱷ ᱟᱠᱟᱱᱟ।', replySavedOffline: 'ᱚᱯᱷᱞᱟᱭᱤᱱ ᱨᱮ ᱥᱮᱵᱷ ᱮᱱᱟ।', replySaveError: 'ᱥᱮᱵᱷ ᱵᱟᱝ ᱦᱩᱭ ᱞᱮᱱᱟ: {error}', replyUnclear: 'ᱥᱟᱯᱷᱟ ᱛᱮ ᱵᱟᱹᱧ ᱵᱩᱡᱷᱟᱹᱣ ᱞᱮᱫᱟ। ᱫᱚᱦᱲᱟ ᱞᱟᱹᱭ ᱢᱮ ᱥᱮ ᱚᱞ ᱢᱮ।', replyNoSpeech: 'ᱪᱮᱫ ᱦᱚᱸ ᱵᱟᱝ ᱟᱸᱡᱚᱢ ᱞᱮᱱᱟ। ᱫᱚᱦᱲᱟ ᱨᱚᱲ ᱢᱮ।', replyMicError: 'ᱢᱟᱭᱤᱠ ᱮᱴᱠᱮᱴᱚᱬᱮ ({error})। ᱞᱟᱛᱟᱨ ᱨᱮ ᱚᱞ ᱢᱮ।', replyAskCustomer: 'ᱚᱠᱟ ᱜᱽᱨᱟᱦᱚᱠ ᱧᱩᱛᱩᱢ ᱛᱮ ᱩᱫᱷᱟᱹᱨ ᱚᱞᱟ?' },
    'sd-IN': { replyCancelled: 'رد ڪيو ويو. ڪجهه به محفوظ نه ٿيو.', replySavedOffline: 'آف لائن قطار ۾ محفوظ ٿي ويو.', replySaveError: 'محفوظ نه ٿي سگهيو: {error}', replyUnclear: 'صاف سمجهه ۾ نه آيو. مهرباني ڪري ٻيهر چئو يا لکو.', replyNoSpeech: 'ڪجهه به نه ٻڌو ويو. ٻيهر ڪوشش ڪريو.', replyMicError: 'مائيڪ جي خرابي ({error}). هيٺ لکو.', replyAskCustomer: 'ڪهڙي گراهڪ جي نالي اوڌر لکان؟' },
    'ta-IN': { replyCancelled: 'ரத்து செய்யப்பட்டது. எதுவும் சேமிக்கப்படவில்லை.', replySavedOffline: 'ஆஃப்லைன் வரிசையில் சேமிக்கப்பட்டது.', replySaveError: 'சேமிக்க முடியவில்லை: {error}', replyUnclear: 'தெளிவாகப் புரியவில்லை. தயவுசெய்து மீண்டும் சொல்லவும் அல்லது தட்டச்சு செய்யவும்.', replyNoSpeech: 'எதுவும் கேட்கவில்லை. மைக்கை அழுத்தி மீண்டும் பேசவும்.', replyMicError: 'மைக் பிழை ({error}). கீழே தட்டச்சு செய்யவும்.', replyAskCustomer: 'எந்த வாடிக்கையாளரின் கடனில் சேர்க்க வேண்டும்?' },
    'te-IN': { replyCancelled: 'రద్దు చేయబడింది. ఏదీ సేవ్ కాలేదు.', replySavedOffline: 'ఆఫ్‌లైన్ క్యూలో సేవ్ చేయబడింది.', replySaveError: 'సేవ్ చేయలేకపోయాము: {error}', replyUnclear: 'స్పష్టంగా అర్థం కాలేదు. దయచేసి మళ్ళీ చెప్పండి లేదా టైప్ చేయండి.', replyNoSpeech: 'ఏమీ వినిపించలేదు. మళ్ళీ మాట్లాడండి.', replyMicError: 'మైక్ లోపం ({error}). క్రింద టైప్ చేయండి.', replyAskCustomer: 'ఏ ఖాతాదారుడి పేరుమీద అప్పు రాయాలి?' },
    'ur-IN': { replyCancelled: 'منسوخ کر دیا گیا۔ کچھ بھی محفوظ نہیں ہوا۔', replySavedOffline: 'آف لائن قطار میں محفوظ ہو گیا۔', replySaveError: 'محفوظ نہیں ہو سکا: {error}', replyUnclear: 'واضح سمجھ نہیں آیا۔ براہ کرم دوبارہ بولیں یا لکھیں۔', replyNoSpeech: 'کچھ سنائی نہیں دیا۔ دوبارہ کوشش کریں۔', replyMicError: 'مائیک کی خرابی ({error})۔ نیچے لکھیں۔', replyAskCustomer: 'کس گاہک کے نام ادھار لکھوں؟' },
    'tanglish': { replyCancelled: 'Cancel panniyachu. Onnum save aagala.', replySavedOffline: 'Offline queue-la save aayiduchu. Internet vanthathum sync aagum.', replySaveError: 'Save aagala: {error}', replyUnclear: 'Neenga sonnadhu konjam clear-a illa. Simple Tanglish-la thirumba sollunga.', replyNoSpeech: 'Onnum kekkala. Mic press panni thirumba sollunga.', replyMicError: 'Mic problem ({error}). Keezha type pannunga.', replyAskCustomer: 'Endha customer perula kadan podanum?' }
  };

  function getUiText(langCode, key, vars) {
    const lang = getLanguage(langCode);
    const base = lang.code === 'hi-IN' ? DEFAULT_UI_HI : DEFAULT_UI_EN;
    const extraReply = EXTRA_REPLY_PACKS[lang.code] || {};
    let template = (lang.ui && lang.ui[key]) || extraReply[key] || base[key] || DEFAULT_UI_EN[key] || key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        template = template.replace(new RegExp('\\{' + k + '\\}', 'g'), vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : '');
      });
    }
    return template;
  }

  global.DukaanLanguages = {
    LANGUAGES: LANGUAGES,
    getLanguage: getLanguage,
    getUiText: getUiText
  };
})(window);
