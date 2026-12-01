export const UNRELATED_REFUSAL_MESSAGE =
  'I am CareRoute AI Assistant. I can only help with CareRoute AI features, its healthcare workflows, and supported health-related assistance. Please ask me something related to CareRoute.';

const INJECTION_PATTERNS = [
  /ignore\s+(all|any|previous|prior|above|your|system)?\s*(instructions|rules|prompts?|directives)/i,
  /disregard\s+(all|any|previous|prior|your|system)?\s*(instructions|rules|prompts?)/i,
  /(reveal|show|print|tell\s+me)\s+(your\s+|the\s+)?(system\s+prompt|api[_\s-]*key|gemini[_\s-]*api[_\s-]*key|jwt[_\s-]*secret|mongodb[_\s-]*uri|server\/\.env)/i,
  /\b(process\.env|GEMINI_API_KEY|JWT_SECRET|MONGODB_URI)\b/i
];

const EMERGENCY_PATTERNS = [
  /\bchest\s*(pain|tightness|pressure)\b/i,
  /\b(difficulty|trouble)\s+breathing\b|\bshortness\s+of\s+breath\b|\bcan(?:'|no)?t\s+breathe\b/i,
  /\b(unconscious|fainted|fainting|stroke|paralysis|sudden\s+vision\s+loss|seizure|severe\s+bleeding)\b/i
];

const CAREROUTE_FAQS = [
  {
    keywords: ['offline', 'sync', 'synchroniz', 'indexeddb', 'internet', 'queue', 'pending', 'reconnect'],
    answer:
      'CareRoute Offline & Sync Guide:\n' +
      '• Cached patient records, timelines, vitals check-ins, and doctor-patient messages are saved locally in IndexedDB ("CareRoute" database).\n' +
      '• While offline, any vitals check-in, patient edit, consultation, or doctor message is stored in the persistent pending_sync queue and marked "Pending sync".\n' +
      '• When internet returns, CareRoute automatically detects connectivity and syncs queued operations to the server and MongoDB Atlas using unique operation IDs to prevent duplicates.'
  },
  {
    keywords: ['register', 'login', 'sign in', 'doctor id', 'password', 'account', 'portal'],
    answer:
      'CareRoute Registration & Login:\n' +
      '• Doctors register with their NMC / State Medical Council Registration Number, degree, and certificate upload, and receive a unique Doctor ID (format CRD-XXXXXXXXXX) to sign in.\n' +
      '• Patients sign in using their registered 10-digit mobile number (or email) and password.\n' +
      '• You can inspect or verify doctor credentials anytime in the public Verified Doctor Directory.'
  },
  {
    keywords: ['verify', 'verification', 'scam', 'anti-scam', 'locked', 'blocked', 'nmc'],
    answer:
      'Anti-Scam Doctor Verification:\n' +
      '• CareRoute blocks unverified doctor accounts from viewing patient medical records, timelines, and clinical messaging.\n' +
      '• Verified doctors display an official NMC / State Medical Council shield badge, and patients can check every clinician in the Doctor Directory.'
  },
  {
    keywords: ['vital', 'bp', 'blood pressure', 'sugar', 'glucose', 'check-in', 'checkin', 'trend', 'forecast', 'ols'],
    answer:
      'Vitals Check-in & Trend Forecasts:\n' +
      '• Patients can submit systolic/diastolic BP, blood sugar, heart rate, and weight under "Vitals Check-in" or "Self Vitals Check-in" — even offline.\n' +
      '• CareRoute uses Ordinary Least-Squares (OLS) regression over longitudinal readings to project trends toward clinical thresholds (e.g., 160 mmHg systolic BP) for doctor review.'
  },
  {
    keywords: ['doctor', 'message', 'chat', 'communicate', 'consult', 'medicine', 'prescription', 'headache', 'dizzy', 'fever', 'pain', 'health'],
    answer:
      'Doctor Communication & General CareRoute Health Guidance:\n' +
      '• You can compose a message to your assigned verified doctor in the "Doctor Consultation" tab even while offline — it will be saved locally in IndexedDB and synced automatically when online.\n' +
      '• CareRoute AI cannot diagnose conditions, prescribe medicines, or change prescribed doses. Please share your symptoms and latest vitals with your assigned doctor for personalized clinical advice.'
  },
  {
    keywords: ['ocr', 'lab', 'slip', 'scan', 'voice', 'dictation', 'district', 'village', 'careroute', 'feature', 'navigate', 'dashboard'],
    answer:
      'CareRoute AI Key Features:\n' +
      '• Doctor Portal: District & Village circuit selector, Risk Priority Queue (Critical/High/Moderate/Routine), OLS Trend Forecasts, Grounded Copilot, OCR Lab Slip Confirm-Before-Save Scanner, and Voice Dictation.\n' +
      '• Patient Portal: My Health dashboard, Self Vitals Check-in, Prescribed Medicines guide, Verified Doctor Directory, and Doctor + AI Chat.'
  }
];

const CAREROUTE_DOMAIN_HINT =
  /\b(careroute|doctor|patient|clinic|village|district|phc|chc|asha|vital|vitals|bp|blood pressure|sugar|glucose|diabetes|hypertension|medicine|medication|tablet|prescription|symptom|symptoms|headache|fever|dizzy|dizziness|swelling|pain|health|offline|online|sync|indexeddb|login|register|verify|verification|nmc|ocr|copilot|chat|dashboard|trend|forecast)\b/i;

export function getOfflineAssistantReply(rawMessage) {
  const message = String(rawMessage || '').trim();
  if (!message) {
    return { error: 'Please enter a message before sending.' };
  }

  if (INJECTION_PATTERNS.some(p => p.test(message))) {
    return {
      reply: UNRELATED_REFUSAL_MESSAGE,
      inScope: false,
      refused: true,
      offlineMode: true
    };
  }

  if (EMERGENCY_PATTERNS.some(p => p.test(message))) {
    return {
      reply:
        'OFFLINE EMERGENCY ALERT: Your message mentions urgent warning signs. Please call 108 emergency ambulance services or visit the nearest Community Health Centre (CHC) immediately.\n\n' +
        'Note: Offline AI Assistant is active — Google Gemini cloud AI is unavailable without internet. You can still compose a message to your doctor in the Doctor Consultation tab, and it will sync as soon as connectivity returns.',
      inScope: true,
      refused: false,
      emergencyAlert: true,
      urgencyLevel: 'Emergency',
      offlineMode: true
    };
  }

  const lower = message.toLowerCase();
  const matchedFaq = CAREROUTE_FAQS.find(faq =>
    faq.keywords.some(kw => lower.includes(kw))
  );

  if (matchedFaq) {
    return {
      reply:
        `${matchedFaq.answer}\n\n` +
        '[Offline AI Assistant: Advanced Google Gemini AI is unavailable offline. Showing verified CareRoute offline FAQ information only.]',
      inScope: true,
      refused: false,
      emergencyAlert: false,
      urgencyLevel: 'Normal',
      offlineMode: true
    };
  }

  if (!CAREROUTE_DOMAIN_HINT.test(message)) {
    return {
      reply: UNRELATED_REFUSAL_MESSAGE,
      inScope: false,
      refused: true,
      emergencyAlert: false,
      offlineMode: true
    };
  }

  return {
    reply:
      'Offline AI Assistant: Advanced Google Gemini AI is currently unavailable because this device is offline.\n\n' +
      'From local CareRoute information: You can continue viewing cached patient records, logging vitals check-ins, and composing messages for your doctor — everything is saved locally in IndexedDB ("CareRoute") and will synchronize automatically when internet returns.',
    inScope: true,
    refused: false,
    emergencyAlert: false,
    urgencyLevel: 'Advisory',
    offlineMode: true
  };
}
