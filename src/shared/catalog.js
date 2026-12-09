/* Shared catalog: phases, engines, LLM providers, defaults, settings helpers.
 * Classic script: loaded by content scripts, popup, options and (via side-effect
 * import) the module service worker. Exposes globalThis.VATShared. */
(function (g) {
  'use strict';

  const PHASES = [
    { id: 1, title: 'المرحلة 1 — يوتيوب', short: 'يوتيوب',
      desc: 'ترجمة ترجمات يوتيوب الموجودة (يدوية أو تلقائية) وعرضها بالعربية فوق الفيديو.' },
    { id: 2, title: 'المرحلة 2 — أي فيديو', short: 'أي فيديو',
      desc: 'أي موقع: مسارات الترجمة في عنصر الفيديو + التقاط ملفات VTT/SRT/TTML من الشبكة + ذاكرة مؤقتة للترجمات.' },
    { id: 3, title: 'المرحلة 3 — ترجمة ذكية', short: 'ذكية',
      desc: 'دمج المقاطع إلى جمل كاملة + سياق للنموذج + قاموس مصطلحات + اختيار اللهجة.' },
    { id: 4, title: 'المرحلة 4 — تفريغ صوتي', short: 'صوتي',
      desc: 'للفيديوهات بلا ترجمة: التقاط صوت التبويب ← تحويله لنص (Whisper/Deepgram) ← ترجمة مباشرة.' },
    { id: 5, title: 'المرحلة 5 — تصدير ودبلجة', short: 'دبلجة',
      desc: 'تصدير ترجمة عربية SRT/VTT + دبلجة صوتية عربية مع خفض صوت الفيديو الأصلي.' },
  ];

  const ENGINES = [
    { id: 'google-free', name: 'Google Translate (مجاني)', needs: [] },
    { id: 'microsoft-free', name: 'Microsoft Translator (مجاني)', needs: [] },
    { id: 'chrome-builtin', name: 'مترجم المتصفح المدمج (على الجهاز)', needs: [] },
    { id: 'llm', name: 'نموذج لغة كبير LLM (أفضل جودة — Gemini/Groq مجانًا)', needs: [] },
    { id: 'deepl', name: 'DeepL API', needs: ['deepl'] },
    { id: 'microsoft', name: 'Azure Microsoft Translator', needs: ['microsoft'] },
    { id: 'google-cloud', name: 'Google Cloud Translation', needs: ['googleCloud'] },
  ];

  /* type: openai (OpenAI-compatible /chat/completions), anthropic, gemini.
   * models are suggestions only: the model field is free text. */
  const LLM_PROVIDERS = {
    openai: { name: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1',
      models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4.1', 'gpt-5-mini', 'gpt-5'],
      keyUrl: 'https://platform.openai.com/api-keys' },
    anthropic: { name: 'Anthropic Claude', type: 'anthropic', baseUrl: 'https://api.anthropic.com/v1',
      models: ['claude-haiku-4-5', 'claude-sonnet-4-5', 'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
      keyUrl: 'https://console.anthropic.com/settings/keys' },
    gemini: { name: 'Google Gemini', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      models: ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.1-pro-preview'],
      keyUrl: 'https://aistudio.google.com/app/apikey' },
    deepseek: { name: 'DeepSeek', type: 'openai', baseUrl: 'https://api.deepseek.com/v1',
      models: ['deepseek-chat'], keyUrl: 'https://platform.deepseek.com/api_keys' },
    groq: { name: 'Groq', type: 'openai', baseUrl: 'https://api.groq.com/openai/v1',
      models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
      keyUrl: 'https://console.groq.com/keys' },
    mistral: { name: 'Mistral', type: 'openai', baseUrl: 'https://api.mistral.ai/v1',
      models: ['mistral-small-latest', 'mistral-large-latest'], keyUrl: 'https://console.mistral.ai/api-keys' },
    xai: { name: 'xAI Grok', type: 'openai', baseUrl: 'https://api.x.ai/v1',
      models: ['grok-3-mini', 'grok-4'], keyUrl: 'https://console.x.ai' },
    qwen: { name: 'Alibaba Qwen (DashScope)', type: 'openai', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      models: ['qwen-plus', 'qwen-max', 'qwen-turbo'], keyUrl: 'https://dashscope.console.aliyun.com/apiKey' },
    openrouter: { name: 'OpenRouter (مئات النماذج)', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1',
      models: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-4.5', 'google/gemini-3.5-flash',
        'deepseek/deepseek-chat', 'qwen/qwen-2.5-72b-instruct', 'meta-llama/llama-3.3-70b-instruct'],
      keyUrl: 'https://openrouter.ai/keys' },
    ollama: { name: 'Ollama (محلي)', type: 'openai', baseUrl: 'http://localhost:11434/v1', noKey: true,
      models: ['qwen2.5:7b', 'llama3.1:8b', 'gemma2:9b', 'aya-expanse:8b'] },
    lmstudio: { name: 'LM Studio (محلي)', type: 'openai', baseUrl: 'http://localhost:1234/v1', noKey: true,
      models: ['local-model'] },
    custom: { name: 'مخصص (متوافق مع OpenAI)', type: 'openai', baseUrl: '', models: [] },
  };

  const STT_PROVIDERS = {
    groq: { name: 'Groq Whisper (سريع ورخيص)', url: 'https://api.groq.com/openai/v1/audio/transcriptions',
      models: ['whisper-large-v3-turbo', 'whisper-large-v3'], keyName: 'groq' },
    openai: { name: 'OpenAI', url: 'https://api.openai.com/v1/audio/transcriptions',
      models: ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'whisper-1'], keyName: 'openai' },
    deepgram: { name: 'Deepgram', url: 'https://api.deepgram.com/v1/listen',
      models: ['nova-3', 'nova-2'], keyName: 'deepgram' },
    custom: { name: 'مخصص (Whisper متوافق مع OpenAI)', url: '',
      models: ['whisper-1', 'Systran/faster-whisper-large-v3'], keyName: 'custom' },
  };

  const DIALECTS = {
    msa: 'العربية الفصحى المعاصرة',
    gulf: 'اللهجة الخليجية',
    saudi: 'اللهجة السعودية',
    egyptian: 'اللهجة المصرية',
    levantine: 'اللهجة الشامية',
    maghrebi: 'اللهجة المغاربية',
  };

  const KEY_FIELDS = [
    ['openai', 'OpenAI'], ['anthropic', 'Anthropic'], ['gemini', 'Google Gemini'], ['deepseek', 'DeepSeek'],
    ['groq', 'Groq'], ['mistral', 'Mistral'], ['xai', 'xAI'], ['qwen', 'DashScope (Qwen)'],
    ['openrouter', 'OpenRouter'], ['custom', 'مخصص'], ['deepl', 'DeepL'], ['microsoft', 'Azure Translator'],
    ['googleCloud', 'Google Cloud'], ['deepgram', 'Deepgram'],
  ];

  const DEFAULTS = {
    enabled: true,
    phase: 5,
    engine: 'google-free',
    sourceLang: 'auto',
    llm: {
      provider: 'openai',
      models: {},
      baseUrls: {},
      temperature: 0.2,
      batchSize: 25,
    },
    keys: {},
    microsoftRegion: '',
    display: {
      fontScale: 4.5, // % of video height
      position: 'bottom',
      bilingual: false,
      bgOpacity: 0.55,
      color: '#ffffff',
      hideNative: true,
      showPending: true,
    },
    dialect: 'msa',
    glossary: '',
    customPrompt: '',
    stt: { provider: 'groq', model: '', chunkSeconds: 6, language: '', vad: 0.004, baseUrl: '' },
    tts: { enabled: false, provider: 'browser', voice: '', openaiVoice: 'alloy',
      openaiModel: 'gpt-4o-mini-tts', duck: 0.2, rate: 1.0 },
  };

  function isObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
  function deepMerge(base, over) {
    const out = Array.isArray(base) ? base.slice() : { ...base };
    if (!isObj(over)) return out;
    for (const k of Object.keys(over)) {
      out[k] = isObj(base[k]) && isObj(over[k]) ? deepMerge(base[k], over[k]) : over[k];
    }
    return out;
  }

  async function getSettings() {
    const { settings } = await chrome.storage.local.get('settings');
    return deepMerge(DEFAULTS, settings || {});
  }
  async function saveSettings(patch) {
    const cur = await getSettings();
    const next = deepMerge(cur, patch);
    await chrome.storage.local.set({ settings: next });
    return next;
  }
  // model IDs that providers have retired -> replacement
  const RETIRED = {
    'llama-3.3-70b-versatile': 'openai/gpt-oss-120b', 'llama-3.1-8b-instant': 'openai/gpt-oss-20b',
    'qwen/qwen3-32b': 'qwen/qwen3.8-27b', 'gemini-2.5-flash': 'gemini-3.5-flash',
    'gemini-2.5-flash-lite': 'gemini-3.1-flash-lite', 'gemini-2.5-pro': 'gemini-3.1-pro-preview',
  };
  function llmModel(s) {
    const pid = s.llm.provider;
    const p = LLM_PROVIDERS[pid] || LLM_PROVIDERS.openai;
    const m = (s.llm.models && s.llm.models[pid]) || p.models[0] || '';
    return RETIRED[m] || m;
  }
  function sttModel(s) {
    const p = STT_PROVIDERS[s.stt.provider] || STT_PROVIDERS.groq;
    return s.stt.model && p.models.includes(s.stt.model) ? s.stt.model : (s.stt.model || p.models[0]);
  }

  g.VATShared = { PHASES, ENGINES, LLM_PROVIDERS, STT_PROVIDERS, DIALECTS, KEY_FIELDS, DEFAULTS,
    deepMerge, getSettings, saveSettings, llmModel, sttModel };
})(globalThis);
