// Gemini: plain-language reasons and the monthly Loop 2 summary.
// The AI never decides anything; its text is checked against the computed facts (EC-44, EC-45, EC-46).
const MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";
const TIMEOUT_MS = 8000;

async function gemini(prompt: string, maxTokens = 1024): Promise<string | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens, thinkingConfig: { thinkingBudget: 0 } },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.candidates?.[0]?.finishReason !== "STOP") return null; // cut off or blocked → template
    const text: string | undefined = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
    return text?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Every number the AI writes must come from the facts or the rules.
function numbersAllowed(text: string, facts: Record<string, unknown>): boolean {
  const allowed = new Set<string>(["1.5", "25", "20", "15", "0.5", "2", "3", "4", "6", "12", "14", "52", "1"]);
  for (const v of Object.values(facts)) {
    if (typeof v === "number") {
      allowed.add(String(v));
      allowed.add(String(Math.round(v)));
      allowed.add(String(Math.abs(v)));
      allowed.add(v.toFixed(1));
    }
    // Numbers inside text facts (e.g. "Almond Milk 500ml") are allowed too.
    if (typeof v === "string") for (const n of v.match(/\d+(?:\.\d+)?/g) ?? []) allowed.add(n);
  }
  const found = text.replace(/SKU\d+/g, "").replace(/(\d),(?=\d{2,3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? [];
  return found.every((n) => allowed.has(n) || allowed.has(String(Number(n))));
}

export async function explainFlag(
  facts: Record<string, string | number | boolean | null>,
  template: string
): Promise<{ text: string; source: "ai" | "template"; note?: string }> {
  const prompt = `You write the one-line reason shown next to a stock flag in a demand-planning tool used by an experienced planner.
Write ONE or TWO short sentences (max 40 words) saying why this product got this decision.
Style: professional, warm and plain English that anyone can follow. Use complete, grammatically correct sentences and say "weeks of stock" rather than "cover".
Don't greet or name anyone. Don't repeat the product name. Don't say "the decision is" or mention field names.
Never mention an order of 0. Mention festival demand only if festival_ahead is true. Mention the hold only if hold is true.
Use only numbers that appear in the facts. Don't invent causes, dates or advice. No markdown.
Facts (JSON): ${JSON.stringify(facts)}`;
  const text = await gemini(prompt);
  if (!text || !/[.!]$/.test(text)) return { text: template, source: "template", note: "EC-44: The AI service was unavailable, so the standard explanation is shown." };
  if (!numbersAllowed(text, facts) || /\b[a-z]+_[a-z_]+\b/.test(text)) return { text: template, source: "template", note: "EC-45: The AI wording did not pass the accuracy check, so the standard explanation is shown." };
  return { text, source: "ai" };
}

export async function summariseReasons(
  reasons: { sku: string; action: string; suggested: number; final: number | null; reason: string }[]
): Promise<string | null> {
  if (reasons.length < 3) return null; // EC-46
  const prompt = `You help the demand planner review why the planning team changed or rejected the system's reorder suggestions this month.
Group the reasons into patterns and suggest at most 3 specific rule tweaks he could consider (e.g. a threshold or multiplier for a product group).
Be concrete and brief (max 120 words, bullet points with "- "). Only the demand planner can approve rule changes, so phrase them as suggestions.
Decisions (JSON): ${JSON.stringify(reasons)}`;
  return gemini(prompt, 400);
}
