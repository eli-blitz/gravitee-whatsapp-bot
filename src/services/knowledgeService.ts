import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ConversationLanguage } from "../types.js";

interface KnowledgeRule {
  keywords: string[];
  answer: Record<ConversationLanguage, string>;
}

export interface KnowledgeResponse {
  answer: string;
  confidence: number;
}

const RULES: KnowledgeRule[] = [
  {
    keywords: ["החזר מס", "למה מגיע", "למה אפשר לקבל", "refund", "tax refund", "eligible"],
    answer: {
      he: "החזר מס יכול להיווצר כשנוכה בפועל מס גבוה יותר ממה שבאמת היית צריך לשלם בשנה כולה. זה קורה לעיתים בעקבות החלפת עבודות, תקופת אבטלה או חל\"ת, זיכויים שלא נוצלו, הפסדים בשוק ההון, משיכת פנסיה או פיצויים, ובמקרים מסוימים גם ביטוח חיים או משכנתא.",
      en: "A tax refund can happen when more tax was withheld than you actually owed for the full year. Common reasons include changing jobs, unemployment or unpaid leave, unused tax credits, capital market losses, pension or severance withdrawals, and in some cases life insurance or mortgage-related credits.",
    },
  },
  {
    keywords: ["שני בני הזוג", "שני בני זוג", "בן הזוג", "בת הזוג", "spouse", "married", "both partners"],
    answer: {
      he: "בזוג נשוי בדרך כלל חשוב לצרף את שני בני הזוג, כי הבדיקה נעשית ברמת משק הבית. כך אפשר לבדוק את התמונה המלאה ולוודא שלא מפספסים זיכויים או החזר פוטנציאלי.",
      en: "For married couples, it is usually important to include both spouses because the professional review is done at the household level and that is often the best way to maximize the possible refund.",
    },
  },
  {
    keywords: ["מסמכי זיהוי", "תעודת זהות", "זיהוי", "id", "identification"],
    answer: {
      he: "אנחנו מבקשים שני מסמכי זיהוי כי זו דרישה פורמלית לצורך הרשאה וטיפול נכון בפרטים האישיים, וגם כדי לשמור על פרטיות וביטחון הלקוח.",
      en: "We ask for two identification documents because this is a formal requirement for proper authorization and handling of personal details, and it also helps protect customer privacy and security.",
    },
  },
  {
    keywords: ["עלות", "עמלה", "תשלום", "כמה זה עולה", "fee", "cost", "price"],
    answer: {
      he: "הבדיקה הראשונית היא ללא עלות, ואנחנו עובדים במודל הצלחה: התשלום נגבה רק אחרי שההחזר נכנס בפועל לחשבון. העמלה הרגילה היא 17% בתוספת מע\"מ מגובה ההחזר שהתקבל, ובמקרים מסוימים יש עמלת מינימום לפי ההסכם.",
      en: "The initial review is free, and the service works on a success-fee model: payment is charged only after the refund is actually received in your account. The standard fee is 17% plus VAT of the refund amount received, and in some cases there is a minimum fee according to the agreement.",
    },
  },
  {
    keywords: ["חינם", "בדיקה חינם", "ללא עלות", "free", "free check"],
    answer: {
      he: "כן. אין דמי פתיחת תיק ואין עלות עבור הבדיקה המקדימה. אם לא נמצא החזר, לא משלמים.",
      en: "Yes. There is no file opening fee and no charge for the initial review. If no refund is found, there is no payment.",
    },
  },
  {
    keywords: ["תהליך", "איך זה עובד", "שלבי העבודה", "process", "how does it work"],
    answer: {
      he: "בדרך כלל התהליך כולל חתימה על הסכם וייפוי כוח, תשאול קצר למיצוי הזיכויים, איסוף מסמכים וחישוב ההחזר, ואז הגשה ומעקב עד לקבלת הכסף.",
      en: "The process usually includes signing a service agreement and power of attorney, a short questionnaire to maximize credits, collecting documents and calculating the refund, and then filing and follow-up until the money is received.",
    },
  },
  {
    keywords: ["ייפוי כוח", "יפוי כוח", "power of attorney", "authorization"],
    answer: {
      he: "בתחילת התהליך חותמים על הסכם שירות ועל ייפוי כוח מול מס הכנסה וביטוח לאומי, כדי שנוכל לאסוף נתונים ומסמכים ולטפל בתיק בצורה מסודרת.",
      en: "At the beginning of the process, the customer signs a service agreement and a power of attorney for the tax authority and national insurance, so the team can collect data and documents and handle the case properly.",
    },
  },
  {
    keywords: ["מסמכים", "טפסים", "106", "documents", "forms"],
    answer: {
      he: "אחרי פתיחת התהליך אנחנו אוספים את רוב המסמכים האפשריים דרך ייפוי הכוח, כולל טפסים רלוונטיים כמו 106 ואישורים נוספים. אם יש מסמכים שאין אליהם גישה אוטומטית, אנחנו מסייעים גם בליקוט שלהם לפי הצורך.",
      en: "After the process starts, most available documents can be collected through the power of attorney, including relevant forms such as 106 and other confirmations. If some documents are not available automatically, the team can also help gather them when needed.",
    },
  },
  {
    keywords: ["כמה זמן", "משך", "timing", "how long", "how much time"],
    answer: {
      he: "משך הטיפול משתנה לפי המקרה והרשויות. בדרך כלל הבדיקה הראשונית נעשית תוך כמה ימי עסקים, אבל מועד קבלת ההחזר בפועל תלוי ברשות המסים ובאופן הטיפול בתיק.",
      en: "Timing depends on the case and the authorities. The initial review is usually handled within a few business days, but the actual refund timing depends on the tax authority and how the case is processed.",
    },
  },
  {
    keywords: ["עצמאי", "רואה חשבון", "רו\"ח", "self employed", "accountant"],
    answer: {
      he: "אם מדובר בעצמאי, במיוחד אם כבר יש רואה חשבון, זה מצריך בדיקה אנושית מעמיקה יותר. במקרים כאלה עדיף שנציג אנושי יעבור על המצב לפני שמבטיחים התאמה לשירות.",
      en: "If the customer is self-employed, especially if they already have an accountant, the case usually requires deeper human review. In those situations it is better for a team member to review the details before confirming fit for the service.",
    },
  },
  {
    keywords: ["יוסי", "שיחה", "call", "schedule a call"],
    answer: {
      he: "כן, יש גם אפשרות לתאם שיחת המשך עם יוסי כשזה רלוונטי.",
      en: "Yes, there is also an option to schedule a follow-up call with Yossi when that is relevant.",
    },
  },
];

export class KnowledgeService {
  private readonly rawText: string;

  constructor(sourcePath = path.resolve("docs", "מידע עבור הבוט.pdf")) {
    this.rawText = this.loadText(sourcePath);
  }

  answer(question: string, language: ConversationLanguage): KnowledgeResponse | null {
    if (!this.rawText.trim()) {
      return null;
    }

    const normalized = question.trim().toLowerCase();
    if (!normalized || !this.looksLikeQuestion(normalized)) {
      return null;
    }

    let bestRule: KnowledgeRule | undefined;
    let bestScore = 0;

    for (const rule of RULES) {
      const score = rule.keywords.reduce(
        (sum, keyword) => sum + (normalized.includes(keyword.toLowerCase()) ? 1 : 0),
        0,
      );
      if (score > bestScore) {
        bestRule = rule;
        bestScore = score;
      }
    }

    if (!bestRule || bestScore === 0) {
      return null;
    }

    return {
      answer: bestRule.answer[language],
      confidence: Math.min(1, bestScore / 2),
    };
  }

  getSourceText(): string {
    return this.rawText;
  }

  private looksLikeQuestion(text: string): boolean {
    return /[?؟]/.test(text) ||
      ["איך", "כמה", "למה", "מתי", "איזה", "האם", "אפשר", "what", "how", "why", "when", "can i", "do i"].some(
        (marker) => text.includes(marker),
      );
  }

  private loadText(sourcePath: string): string {
    if (!fs.existsSync(sourcePath)) {
      return "";
    }

    try {
      return execFileSync("pdftotext", [sourcePath, "-"], {
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
      }).trim();
    } catch {
      return "";
    }
  }
}
