import { NextRequest, NextResponse } from "next/server";

export interface ScannedMatchItem {
  game_label: string;
  home_team: string;
  opponent: string;
  match_date: string;
  match_time: string;
  pitch: string;
  age_category: string;
  detected_category: string;
  remarks: string;
}

interface ScanScheduleRequest {
  imageBase64?: string;
  mimeType?: string;
  targetCategory?: string;
  fallbackCategory?: string;
  availableCategories?: string[];
  teamFilter?: string;
  defaultDate?: string;
  tournamentTitle?: string;
}

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const DEFAULT_CATEGORIES = ["U-8", "U-10", "U-12", "U-14", "U-16", "U-18", "Senior"];
const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-flash-latest"];
const GROQ_VISION_MODELS = [
  "qwen/qwen3.8-27b",
  "meta-llama/llama-4-scout-17b-16e-instruct",
];

function normalizeTimeTo24H(raw: string): string {
  const s = raw.trim().toUpperCase().replace(/\./g, ":");
  if (!s) return "";

  // Match formats like "8:30 AM", "08:30AM", "1:15 PM", "13:45", "8 AM"
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(AM|PM)?$/);
  if (!m) {
    // Try extracting the first time token in a range like "8:00 - 8:30 AM" or "08:00-08:25"
    const range = s.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/);
    if (!range) return "";
    let h = Number(range[1]);
    const min = Number(range[2]);
    const suffix = range[3] || (s.includes("PM") ? "PM" : s.includes("AM") ? "AM" : "");
    if (suffix === "PM" && h < 12) h += 12;
    if (suffix === "AM" && h === 12) h = 0;
    if (h < 0 || h > 23 || min < 0 || min > 59) return "";
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }

  let h = Number(m[1]);
  const min = Number(m[2] ?? "0");
  const suffix = m[3] || "";
  if (suffix === "PM" && h < 12) h += 12;
  if (suffix === "AM" && h === 12) h = 0;
  if (h < 0 || h > 23 || min < 0 || min > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function normalizeDateISO(raw: string, fallback: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    if (y >= 2020 && y <= 2035) return `${y}-${m}-${day}`;
  }
  return fallback;
}

function mapCategoryToAvailable(
  detected: string,
  available: string[],
  fallback: string
): string {
  const clean = detected.trim();
  if (!clean) return fallback;

  const exact = available.find((c) => c.toLowerCase() === clean.toLowerCase());
  if (exact) return exact;

  // Match age number, e.g. "U-15 Girls" or "15U Girls" -> nearest available category >= age (e.g. U-16)
  const ageMatch = clean.match(/(?:u[-\s]?|under\s*)(\d{1,2})|(\d{1,2})\s*u\b/i);
  if (ageMatch) {
    const num = Number(ageMatch[1] || ageMatch[2]);
    if (!Number.isNaN(num)) {
      const exactNum = available.find((c) => {
        const cm = c.match(/(\d{1,2})/);
        return cm && Number(cm[1]) === num;
      });
      if (exactNum) return exactNum;

      const numericCats = available
        .map((c) => {
          const cm = c.match(/(\d{1,2})/);
          return cm ? { cat: c, num: Number(cm[1]) } : null;
        })
        .filter((x): x is { cat: string; num: number } => x !== null)
        .sort((a, b) => a.num - b.num);

      const nextHigher = numericCats.find((x) => x.num >= num);
      if (nextHigher) return nextHigher.cat;
      if (numericCats.length > 0) return numericCats[numericCats.length - 1].cat;
    }
  }

  if (/senior|open|adult|mens|womens/i.test(clean)) {
    const senior = available.find((c) => /senior/i.test(c));
    if (senior) return senior;
  }

  return fallback;
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    if (Array.isArray(parsed)) {
      return { matches: parsed };
    }
  } catch {
    // Try extracting the outermost JSON block
    const objStart = cleaned.indexOf("{");
    const objEnd = cleaned.lastIndexOf("}");
    if (objStart >= 0 && objEnd > objStart) {
      try {
        const sub = JSON.parse(cleaned.slice(objStart, objEnd + 1));
        if (sub && typeof sub === "object" && !Array.isArray(sub)) {
          return sub as Record<string, unknown>;
        }
      } catch {
        // ignore
      }
    }
  }
  return null;
}

function buildVisionPrompt(params: {
  targetCategory: string;
  teamFilter: string;
  defaultDate: string;
  tournamentTitle: string;
}): string {
  const { targetCategory, teamFilter, defaultDate, tournamentTitle } = params;

  const categoryInstruction = targetCategory
    ? `- If the photo contains multiple divisions, focus on the division matching "${targetCategory}" (match flexible spellings like "${targetCategory}", without hyphens, "U15G", "15U Girls", "Under 15 Girls", etc.).
- IMPORTANT: If the photo is already cropped or does NOT print any division label on it, treat ALL matches in the photo as "${targetCategory}" and extract EVERY SINGLE match row visible.`
    : `- Extract EVERY match from ALL divisions/categories visible in the schedule photo.`;

  const teamInstruction = teamFilter
    ? `- FILTER ONLY matches where the team "${teamFilter}" is playing (match variations like "ALAB", "ALAB FC", "Alab Football Club", "Alab A", "Alab B", "Alab Blue", "Alab White", etc.).
- Put our club team name (e.g. "ALAB FC" or "ALAB FC A") in "home_team", and put the OTHER club/opponent name in "opponent".`
    : `- IMPORTANT: Extract ALL matches between ALL teams visible in the image — NOT just ALAB FC! Include EVERY matchup in the schedule (both ALAB matches and matches between other teams/clubs).
- Put the exact FIRST / LEFT team name printed in "home_team" and the exact SECOND / RIGHT team name printed in "opponent". Never replace another club's name with "ALAB FC".`;

  return `You are an expert football (soccer) tournament schedule extractor.
Analyze the uploaded image of a tournament schedule (it may be a phone camera photo of printed paper, a Messenger/Facebook screenshot, a multi-column table, or a fixture sheet).

Tournament context:
- Tournament: ${tournamentTitle || "Football Tournament"}
- Default match date (use if no date is printed on the photo): ${defaultDate || "unknown"}

Strict extraction rules:
${categoryInstruction}
${teamInstruction}
- Read EVERY row and column carefully (Time, Pitch/Field, Game #, Team A vs Team B, Division/Category, Group/Stage). Do NOT skip any match row.
- If a time range is shown (e.g. "8:00 - 8:25 AM"), use the START time ("08:00") in 24-hour "HH:MM" format.
- Convert 12-hour times accurately to 24-hour "HH:MM" (e.g. "1:30 PM" -> "13:30", "8:00 AM" -> "08:00").
- If a date is printed (e.g. "Dec 14, 2026"), convert to "YYYY-MM-DD". Otherwise use "${defaultDate}".
- Put the exact printed division/category name in "detected_category" (e.g. "U-15 Girls", "U-12 Boys", "U-8"). If none is printed, use "${targetCategory || "U-12"}".
- Put any printed game number in "game_label" (e.g. "Game 1", "Match 4"). If none is printed, number them sequentially ("Game 1", "Game 2", ...).
- Put field/pitch info in "pitch" (e.g. "Pitch 1", "Field A"). Leave "" if not visible.
- Put group/stage/extra details in "remarks" (e.g. "Group A", "Eliminations", "Quarterfinals"). Leave "" if none.
- Do NOT invent matches that are not visible in the image. If no matching games exist, return an empty "matches" array and explain briefly in "notes".

Return ONLY a valid JSON object matching this exact schema (no markdown, no extra text):
{
  "notes": "short summary of what was read from the photo",
  "matches": [
    {
      "game_label": "Game 1",
      "home_team": "${teamFilter ? "ALAB FC" : "Team A Name"}",
      "opponent": "${teamFilter ? "Opponent Club Name" : "Team B Name"}",
      "match_date": "${defaultDate || "2026-12-13"}",
      "match_time": "08:30",
      "pitch": "Pitch 1",
      "detected_category": "${targetCategory || "U-12"}",
      "remarks": ""
    }
  ]
}`;
}

interface ProviderAttemptResult {
  ok: boolean;
  text?: string;
  provider?: string;
  status?: number;
  errorMessage?: string;
  serviceDisabledUrl?: string;
  isZeroQuota?: boolean;
}

async function callGeminiEndpoint(params: {
  url: string;
  apiKey: string;
  prompt: string;
  imageBase64: string;
  mimeType: string;
  label: string;
}): Promise<ProviderAttemptResult> {
  try {
    const res = await fetch(params.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": params.apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: params.prompt },
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.imageBase64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
    });

    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      const errObj =
        data && typeof data.error === "object" && data.error
          ? (data.error as Record<string, unknown>)
          : null;
      const errMsg = String(errObj?.message ?? `HTTP ${res.status}`);
      const rawStr = JSON.stringify(data ?? {});
      const activationMatch = rawStr.match(
        /https:\/\/console\.developers\.google\.com\/apis\/api\/[^"\\\s]+/
      );
      const isZeroQuota =
        rawStr.includes('"quota_limit_value":"0"') ||
        rawStr.includes('"quota_limit_value": "0"');
      return {
        ok: false,
        status: res.status,
        errorMessage: errMsg,
        serviceDisabledUrl: activationMatch?.[0],
        isZeroQuota,
        provider: params.label,
      };
    }

    const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
    const first = candidates[0] as Record<string, unknown> | undefined;
    const content = first?.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    const text = parts
      .map((p) => (p && typeof p === "object" ? String((p as Record<string, unknown>).text ?? "") : ""))
      .join("\n")
      .trim();

    if (!text) {
      return {
        ok: false,
        status: 502,
        errorMessage: "AI returned an empty response for this photo.",
        provider: params.label,
      };
    }

    return { ok: true, text, provider: params.label };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      errorMessage: err instanceof Error ? err.message : "Network error calling Gemini API.",
      provider: params.label,
    };
  }
}

async function callGroqVision(params: {
  apiKey: string;
  model: string;
  prompt: string;
  imageBase64: string;
  mimeType: string;
}): Promise<ProviderAttemptResult> {
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: params.prompt },
              {
                type: "image_url",
                image_url: {
                  url: `data:${params.mimeType};base64,${params.imageBase64}`,
                },
              },
            ],
          },
        ],
      }),
    });

    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      const errObj =
        data && typeof data.error === "object" && data.error
          ? (data.error as Record<string, unknown>)
          : null;
      return {
        ok: false,
        status: res.status,
        errorMessage: String(errObj?.message ?? `Groq HTTP ${res.status}`),
        provider: `Groq Vision (${params.model})`,
      };
    }

    const choices = Array.isArray(data?.choices) ? data.choices : [];
    const first = choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    const text = String(msg?.content ?? "").trim();
    if (!text) {
      return {
        ok: false,
        status: 502,
        errorMessage: "Groq Vision returned an empty response.",
        provider: `Groq Vision (${params.model})`,
      };
    }
    return { ok: true, text, provider: `Groq Vision (${params.model})` };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      errorMessage: err instanceof Error ? err.message : "Network error calling Groq Vision.",
      provider: `Groq Vision (${params.model})`,
    };
  }
}

export async function POST(request: NextRequest) {
  // Basic portal auth check (matches dashboard Bearer token)
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ") || authHeader.length < 16) {
    return NextResponse.json(
      { message: "Please log in to scan tournament schedules." },
      { status: 401 }
    );
  }

  let body: ScanScheduleRequest;
  try {
    body = (await request.json()) as ScanScheduleRequest;
  } catch {
    return NextResponse.json({ message: "Invalid JSON request body." }, { status: 400 });
  }

  const rawImage = String(body.imageBase64 ?? "").trim();
  if (!rawImage) {
    return NextResponse.json(
      { message: "Please take a photo or upload a schedule image first." },
      { status: 400 }
    );
  }

  let mimeType = String(body.mimeType ?? "image/jpeg").toLowerCase();
  let pureBase64 = rawImage;

  const dataUrlMatch = rawImage.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    pureBase64 = dataUrlMatch[2];
  }
  if (mimeType === "image/jpg") mimeType = "image/jpeg";

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return NextResponse.json(
      { message: "Unsupported image format. Please upload JPG, PNG, or WebP." },
      { status: 400 }
    );
  }

  if (pureBase64.length > 9_000_000) {
    return NextResponse.json(
      { message: "Image is too large. Please try a smaller photo or screenshot." },
      { status: 413 }
    );
  }

  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const groqKey = (process.env.GROQ_API_KEY || "").trim();

  if (!geminiKey && !groqKey) {
    return NextResponse.json(
      {
        message:
          "AI Schedule Scanner is not configured yet. Add GEMINI_API_KEY (or GROQ_API_KEY) to .env.local and Vercel Environment Variables.",
      },
      { status: 503 }
    );
  }

  const targetCategory = String(body.targetCategory ?? "").trim();
  const availableCategories =
    Array.isArray(body.availableCategories) && body.availableCategories.length > 0
      ? body.availableCategories.map((c) => String(c).trim()).filter(Boolean)
      : DEFAULT_CATEGORIES;
  const fallbackCategory =
    String(body.fallbackCategory ?? "").trim() || availableCategories[0] || "U-12";
  const teamFilter = String(body.teamFilter ?? "").trim();
  const defaultDate = String(body.defaultDate ?? "").trim();
  const tournamentTitle = String(body.tournamentTitle ?? "").trim();

  const prompt = buildVisionPrompt({
    targetCategory,
    teamFilter,
    defaultDate,
    tournamentTitle,
  });

  const attempts: ProviderAttemptResult[] = [];
  let successResult: ProviderAttemptResult | null = null;

  // Prefer Groq Vision first when GROQ_API_KEY is configured (fast, free-tier multimodal)
  if (groqKey) {
    for (const model of GROQ_VISION_MODELS) {
      const groqAttempt = await callGroqVision({
        apiKey: groqKey,
        model,
        prompt,
        imageBase64: pureBase64,
        mimeType,
      });
      attempts.push(groqAttempt);
      if (groqAttempt.ok) {
        successResult = groqAttempt;
        break;
      }
    }
  }

  if (!successResult && geminiKey) {
    const isVertexExpressKey = geminiKey.startsWith("AQ.");
    const endpoints: Array<{ url: string; label: string }> = [];

    if (isVertexExpressKey) {
      for (const model of GEMINI_MODELS) {
        endpoints.push({
          url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent`,
          label: `Vertex AI (${model})`,
        });
      }
      for (const model of GEMINI_MODELS) {
        endpoints.push({
          url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          label: `Gemini API (${model})`,
        });
      }
    } else {
      for (const model of GEMINI_MODELS) {
        endpoints.push({
          url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          label: `Gemini API (${model})`,
        });
      }
    }

    for (const ep of endpoints) {
      const attempt = await callGeminiEndpoint({
        url: ep.url,
        apiKey: geminiKey,
        prompt,
        imageBase64: pureBase64,
        mimeType,
        label: ep.label,
      });
      attempts.push(attempt);
      if (attempt.ok) {
        successResult = attempt;
        break;
      }
      // If Vertex service is disabled, skip remaining Vertex models and jump straight to AI Studio endpoints
      if (attempt.serviceDisabledUrl && ep.url.includes("aiplatform.googleapis.com")) {
        break;
      }
    }

    // If AQ. key skipped Vertex due to SERVICE_DISABLED, also try Gemini Developer API once
    if (!successResult && isVertexExpressKey) {
      const alreadyTriedDev = attempts.some((a) => a.provider?.startsWith("Gemini API"));
      if (!alreadyTriedDev) {
        const devAttempt = await callGeminiEndpoint({
          url: `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODELS[0]}:generateContent`,
          apiKey: geminiKey,
          prompt,
          imageBase64: pureBase64,
          mimeType,
          label: `Gemini API (${GEMINI_MODELS[0]})`,
        });
        attempts.push(devAttempt);
        if (devAttempt.ok) successResult = devAttempt;
      }
    }
  }

  if (!successResult || !successResult.text) {
    const disabledAttempt = attempts.find((a) => a.serviceDisabledUrl);
    const zeroQuotaAttempt = attempts.find((a) => a.isZeroQuota);
    const lastErr = attempts[attempts.length - 1];

    if (disabledAttempt && zeroQuotaAttempt) {
      return NextResponse.json(
        {
          message:
            "Your Google Cloud API key (AQ.) needs Vertex AI API enabled or an active Gemini quota. Enable Vertex AI API in Google Cloud Console (or switch GEMINI_API_KEY to a standard AIza... key from aistudio.google.com, or add a free GROQ_API_KEY).",
          activationUrl: disabledAttempt.serviceDisabledUrl,
          detail: lastErr?.errorMessage,
        },
        { status: 503 }
      );
    }

    if (zeroQuotaAttempt) {
      return NextResponse.json(
        {
          message:
            "Gemini API returned 0 quota for this Google Cloud project. Create a free AI Studio API key (starts with AIza...) at aistudio.google.com, enable billing on your project, or add a free GROQ_API_KEY.",
          detail: zeroQuotaAttempt.errorMessage,
        },
        { status: 429 }
      );
    }

    return NextResponse.json(
      {
        message: lastErr?.errorMessage || "Failed to scan schedule image with AI Vision.",
      },
      { status: lastErr?.status && lastErr.status >= 400 ? lastErr.status : 502 }
    );
  }

  const parsed = extractJsonObject(successResult.text);
  if (!parsed) {
    return NextResponse.json(
      {
        message:
          "AI could not structure this schedule photo cleanly. Try a clearer or cropped photo of the schedule table.",
      },
      { status: 422 }
    );
  }

  const rawMatches = Array.isArray(parsed.matches) ? parsed.matches : [];
  const normalizedMatches: ScannedMatchItem[] = [];

  rawMatches.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const m = item as Record<string, unknown>;
    const opponent = String(m.opponent ?? "").trim();
    const homeTeam = String(m.home_team ?? "").trim() || (teamFilter ? "ALAB FC" : "Team A");
    if (!opponent) return;

    const detectedCat =
      String(m.detected_category ?? m.age_category ?? targetCategory ?? "").trim();
    const mappedCat = mapCategoryToAvailable(
      detectedCat || targetCategory,
      availableCategories,
      fallbackCategory
    );

    const rawRemarks = String(m.remarks ?? "").trim();
    let finalRemarks = rawRemarks;
    // Preserve custom division label (e.g. "U-15 Girls") in remarks when mapped to nearest DB category (e.g. "U-16")
    if (
      detectedCat &&
      detectedCat.toLowerCase() !== mappedCat.toLowerCase() &&
      !rawRemarks.toLowerCase().includes(detectedCat.toLowerCase())
    ) {
      finalRemarks = rawRemarks ? `${detectedCat} • ${rawRemarks}` : detectedCat;
    }

    normalizedMatches.push({
      game_label: String(m.game_label ?? "").trim() || `Game ${idx + 1}`,
      home_team: homeTeam,
      opponent,
      match_date: normalizeDateISO(String(m.match_date ?? ""), defaultDate),
      match_time: normalizeTimeTo24H(String(m.match_time ?? "")),
      pitch: String(m.pitch ?? "").trim(),
      age_category: mappedCat,
      detected_category: detectedCat || mappedCat,
      remarks: finalRemarks,
    });
  });

  return NextResponse.json({
    provider: successResult.provider,
    notes: String(parsed.notes ?? "").trim(),
    count: normalizedMatches.length,
    matches: normalizedMatches,
  });
}
