import type { Lang } from "@/lib/agent/types";

const en = {
  incoming: "Incoming delivery call", accept: "Accept", decline: "Decline", start: "Start call",
  connecting: "Connecting…", failed: "Couldn’t connect. Please try again.", ended: "Call ended",
  mute: "Mute", unmute: "Unmute", speaker: "Speaker", end: "End call", chat: "Switch to chat",
  captions: "Live captions", listening: "Listening", speaking: "Speaking", thinking: "One moment…",
  muted: "Muted", text: "Type a reply", micError: "Microphone unavailable. Type your reply below.",
  repeat: "Please say that again.", audioError: "Audio unavailable. Follow the captions below.",
  noSpeech: "We couldn’t hear you. Try again or type your reply.", callError: "Couldn’t update the call.",
};
export const voiceLabels: Record<Lang, typeof en> = {
  en,
  hinglish: {
    incoming: "Delivery call aa rahi hai", accept: "Uthayein", decline: "Mana karein", start: "Call karein",
    connecting: "Connect ho raha hai…", failed: "Call nahi lagi. Phir koshish karein.", ended: "Call khatam hui",
    mute: "Mute", unmute: "Unmute", speaker: "Speaker", end: "Call kaatein", chat: "Chat par jaayein",
    captions: "Live baatcheet", listening: "Sun rahe hain", speaking: "Bol rahe hain", thinking: "Ek pal…",
    muted: "Mute hai", text: "Jawab likhein", micError: "Mic nahi chal raha hai. Neeche jawab likhein.",
    repeat: "Phir se boliye.", audioError: "Awaaz nahi aa rahi hai. Neeche padhein.",
    noSpeech: "Sun nahi paaye. Phir koshish karein ya likhein.", callError: "Call update nahi hui.",
  },
  hi: {
    incoming: "डिलीवरी का कॉल आ रहा है", accept: "स्वीकारें", decline: "अस्वीकारें", start: "कॉल करें",
    connecting: "जुड़ रहे हैं…", failed: "कॉल नहीं लगी। फिर कोशिश करें।", ended: "कॉल समाप्त",
    mute: "म्यूट करें", unmute: "म्यूट हटाएँ", speaker: "स्पीकर", end: "कॉल काटें", chat: "चैट पर जाएँ",
    captions: "लाइव कैप्शन", listening: "सुन रहे हैं", speaking: "बोल रहे हैं", thinking: "एक पल…",
    muted: "म्यूट है", text: "जवाब लिखें", micError: "माइक उपलब्ध नहीं है। नीचे जवाब लिखें।",
    repeat: "कृपया फिर से बोलें।", audioError: "आवाज़ उपलब्ध नहीं है। नीचे पढ़ें।",
    noSpeech: "सुनाई नहीं दिया। फिर कोशिश करें या जवाब लिखें।", callError: "कॉल अपडेट नहीं हुई।",
  },
  ta: {
    incoming: "டெலிவரி அழைப்பு", accept: "ஏற்கவும்", decline: "மறுக்கவும்", start: "அழைக்கவும்",
    connecting: "இணைக்கிறோம்…", failed: "இணைக்க முடியவில்லை. மீண்டும் முயல்க.", ended: "அழைப்பு முடிந்தது",
    mute: "ஒலியடக்கு", unmute: "ஒலி இயக்கு", speaker: "ஒலிபெருக்கி", end: "முடி", chat: "உரையாடலுக்கு மாறு",
    captions: "நேரடி உரை", listening: "கேட்கிறோம்", speaking: "பேசுகிறோம்", thinking: "ஒரு நிமிடம்…",
    muted: "ஒலி அடக்கப்பட்டது", text: "பதில் எழுதவும்", micError: "மைக் கிடைக்கவில்லை. கீழே பதில் எழுதவும்.",
    repeat: "மீண்டும் சொல்லவும்.", audioError: "ஒலி கிடைக்கவில்லை. கீழே படிக்கவும்.",
    noSpeech: "கேட்கவில்லை. மீண்டும் முயலவும் அல்லது எழுதவும்.", callError: "அழைப்பை புதுப்பிக்க முடியவில்லை.",
  },
  kn: {
    incoming: "ಡೆಲಿವರಿ ಕರೆ ಬರುತ್ತಿದೆ", accept: "ಸ್ವೀಕರಿಸಿ", decline: "ತಿರಸ್ಕರಿಸಿ", start: "ಕರೆ ಮಾಡಿ",
    connecting: "ಸಂಪರ್ಕಿಸುತ್ತಿದ್ದೇವೆ…", failed: "ಸಂಪರ್ಕ ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.", ended: "ಕರೆ ಮುಗಿದಿದೆ",
    mute: "ಮ್ಯೂಟ್", unmute: "ಮ್ಯೂಟ್ ತೆಗೆಯಿರಿ", speaker: "ಸ್ಪೀಕರ್", end: "ಕರೆ ಮುಗಿಸಿ", chat: "ಚಾಟ್‌ಗೆ ಬದಲಿಸಿ",
    captions: "ನೇರ ಶೀರ್ಷಿಕೆ", listening: "ಕೇಳುತ್ತಿದ್ದೇವೆ", speaking: "ಮಾತನಾಡುತ್ತಿದ್ದೇವೆ", thinking: "ಒಂದು ಕ್ಷಣ…",
    muted: "ಮ್ಯೂಟ್ ಆಗಿದೆ", text: "ಉತ್ತರ ಬರೆಯಿರಿ", micError: "ಮೈಕ್ ಲಭ್ಯವಿಲ್ಲ. ಕೆಳಗೆ ಉತ್ತರ ಬರೆಯಿರಿ.",
    repeat: "ಮತ್ತೆ ಹೇಳಿ.", audioError: "ಧ್ವನಿ ಲಭ್ಯವಿಲ್ಲ. ಕೆಳಗೆ ಓದಿ.",
    noSpeech: "ಕೇಳಿಸಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಬರೆಯಿರಿ.", callError: "ಕರೆ ನವೀಕರಿಸಲಾಗಲಿಲ್ಲ.",
  },
};
