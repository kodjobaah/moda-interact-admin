import type { MERCHANT_PRICING_LOCALES } from "../../merchant-pricing-locales";

type Locale = (typeof MERCHANT_PRICING_LOCALES)[number];

// STOP is a WhatsApp reply command. Translate the instruction around it.
const OPT_OUT_COPY: Record<Locale, string> = {
  en: "Reply STOP to opt out.",
  "zh-Hans": "回复 STOP 取消订阅。",
  "zh-Hant": "回覆 STOP 取消訂閱。",
  cs: "Pro odhlášení odpovězte STOP.",
  da: "Svar STOP for at afmelde dig.",
  nl: "Antwoord met STOP om je af te melden.",
  fi: "Lopeta viestien vastaanottaminen vastaamalla STOP.",
  fr: "Répondez STOP pour vous désabonner.",
  de: "Antworte mit STOP, um dich abzumelden.",
  it: "Rispondi STOP per non ricevere più messaggi.",
  ja: "配信を停止するには「STOP」と返信してください。",
  ko: "수신을 거부하려면 STOP이라고 답장하세요.",
  nb: "Svar STOP for å melde deg av.",
  pl: "Odpowiedz STOP, aby zrezygnować z otrzymywania wiadomości.",
  "pt-BR": "Responda STOP para parar de receber mensagens.",
  "pt-PT": "Responda STOP para deixar de receber mensagens.",
  es: "Responde STOP para dejar de recibir mensajes.",
  sv: "Svara STOP för att avsluta prenumerationen.",
  th: "ตอบกลับ STOP เพื่อยกเลิกการรับข้อความ",
  tr: "Mesaj almayı durdurmak için STOP yazarak yanıt verin.",
};

export const DEFAULT_RECOVERY_OPT_OUT = OPT_OUT_COPY.en;

export function localizedRecoveryOptOut(languageTag: string): string {
  if (!Object.hasOwn(OPT_OUT_COPY, languageTag))
    throw new Error(`Unsupported opt-out language: ${languageTag}.`);
  return OPT_OUT_COPY[languageTag as Locale];
}

export function containsRecoveryOptOutKeyword(text: string): boolean {
  return /\bSTOP\b/i.test(text);
}
