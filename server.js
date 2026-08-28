
import "dotenv/config";
import express from "express";
import { HWPXBuilder, write as writeHwpx } from "hwpx-js";

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-5.4";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.7-flash";

const DIFFICULTY = {
  easy: "쉬움: 개념 확인과 기본 유형 중심. 베이직쎈/라이트쎈/쎈B 정도의 체감 난이도. 특정 교재 문제를 복제하지 말 것.",
  normal: "보통: 개념 응용과 대표 유형 중심. 쎈/올림포스 유형편/모의고사 3점 정도의 체감 난이도. 특정 교재 문제를 복제하지 말 것.",
  hard: "어려움: 복합 사고, 조건 해석, 고난도 응용 중심. 모의고사 4점 이상/일품/수학의 정석 실력편 정도의 체감 난이도. 특정 교재 문제를 복제하지 말 것."
};

const PAPER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    noteTitle: { type: "string" },
    summaryMarkdown: { type: "string" },
    sources: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          url: { type: "string" },
          sourceType: { type: "string", enum: ["official", "public", "reference"] }
        },
        required: ["title", "url", "sourceType"]
      }
    },
    questions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "integer" },
          type: { type: "string", enum: ["objective", "descriptive"] },
          topic: { type: "string" },
          difficulty: { type: "string", enum: ["easy", "normal", "hard"] },
          question: { type: "string" },
          choices: {
            type: "array",
            items: { type: "string" }
          },
          answer: { type: "string" },
          explanation: { type: "string" }
        },
        required: ["id", "type", "topic", "difficulty", "question", "choices", "answer", "explanation"]
      }
    }
  },
  required: ["noteTitle", "summaryMarkdown", "sources", "questions"]
};

const VALIDATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "integer" },
          inScope: { type: "boolean" },
          detectedTopics: { type: "array", items: { type: "string" } },
          reason: { type: "string" }
        },
        required: ["id", "inScope", "detectedTopics", "reason"]
      }
    }
  },
  required: ["results"]
};

function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

function normalizeInput(body) {
  const total = clamp(Number(body.totalQuestions || 20), 1, 50);
  const objectiveRatio = clamp(Number(body.objectiveRatio ?? 50), 0, 100);
  const objectiveCount = Math.round(total * objectiveRatio / 100);
  return {
    provider: body.provider || process.env.DEFAULT_PROVIDER || "openai",
    subject: String(body.subject || "").trim(),
    grade: String(body.grade || "").trim(),
    scope: String(body.scope || "").trim(),
    curriculum: String(body.curriculum || "2022 개정 교육과정").trim(),
    difficulty: ["easy","normal","hard"].includes(body.difficulty) ? body.difficulty : "normal",
    total,
    objectiveRatio,
    objectiveCount,
    descriptiveCount: total - objectiveCount
  };
}

function extractOpenAIText(data) {
  if (data.output_text) return data.output_text;
  for (const item of data.output || []) {
    if (item.type === "message") {
      for (const c of item.content || []) {
        if (c.type === "output_text" && c.text) return c.text;
      }
    }
  }
  throw new Error("OpenAI 응답에서 텍스트를 찾지 못했습니다.");
}

async function openaiCall({ prompt, schema = null, web = false, apiKey }) {
  if (!apiKey) throw new Error("OpenAI API Key가 없습니다.");
  const body = {
    model: OPENAI_MODEL,
    input: prompt,
    tools: web ? [{ type: "web_search" }] : [],
    store: false
  };
  if (schema) {
    body.text = {
      format: {
        type: "json_schema",
        name: "exam_output",
        strict: true,
        schema
      }
    };
  }
  const r = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || `OpenAI HTTP ${r.status}`);
  return extractOpenAIText(data);
}

async function geminiCall({ prompt, schema = null, web = false, apiKey }) {
  if (!apiKey) throw new Error("Gemini API Key가 없습니다.");
  const body = {
    model: GEMINI_MODEL,
    input: prompt
  };
  if (web) body.tools = [{ type: "google_search" }];
  if (schema) {
    body.response_format = {
      type: "text",
      mime_type: "application/json",
      schema
    };
  }
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || `Gemini HTTP ${r.status}`);
  if (data.output_text) return data.output_text;
  if (typeof data.text === "string") return data.text;
  throw new Error("Gemini 응답에서 텍스트를 찾지 못했습니다.");
}

async function aiCall(provider, opts) {
  return provider === "gemini" ? geminiCall(opts) : openaiCall(opts);
}

async function discoverSources(cfg, apiKey) {
  const prompt = `
대한민국 고등학교 시험 대비 자료 탐색기다.

과목: ${cfg.subject}
학년: ${cfg.grade}
교육과정: ${cfg.curriculum}
시험범위: ${cfg.scope}

인터넷을 검색해 이 범위와 관련된 "공식 또는 합법적으로 공개된" 자료만 찾아라.
우선순위:
1. 교육부/교육청/한국교육과정평가원/학교 공개 기출/공공 교육기관
2. 공개된 학습자료
3. 범위와 유형을 파악하기 위한 참고 페이지

중요:
- 쎈, 일품, 수학의 정석 등 상업 문제집의 문제 본문을 복사하거나 재현하지 마라.
- 유료/비공개 자료를 우회하지 마라.
- 검색 결과는 문제를 베끼기 위한 것이 아니라 출제 유형과 교육과정 범위를 참고하기 위한 것이다.
- 각 자료의 제목, URL, 어떤 단원을 참고할 수 있는지 짧게 정리하라.
`;
  return await aiCall(cfg.provider, { prompt, web: true, apiKey });
}

function deterministicScopeGuard(question, scope) {
  const q = `${question.topic} ${question.question}`.toLowerCase();
  const s = scope.toLowerCase();

  // 명백한 범위 이탈을 잡는 보조 안전망. 필요하면 과목별 규칙을 늘리면 된다.
  const groups = [
    { keys: ["미분","도함수","적분"], allow: ["미분","도함수","적분"] },
    { keys: ["삼각함수","sin","cos","tan"], allow: ["삼각함수","sin","cos","tan"] },
    { keys: ["로그","log"], allow: ["로그","log"] },
    { keys: ["지수함수","지수"], allow: ["지수","지수함수"] },
    { keys: ["행렬"], allow: ["행렬"] },
    { keys: ["순열","조합"], allow: ["순열","조합","경우의 수"] }
  ];

  for (const g of groups) {
    const appears = g.keys.some(k => q.includes(k));
    const allowed = g.allow.some(k => s.includes(k));
    if (appears && !allowed) return { ok: false, reason: `코드 필터: ${g.keys[0]} 관련 내용이 시험범위 문자열에 없음` };
  }
  return { ok: true, reason: "코드 필터 통과" };
}

async function generatePaper(cfg, sourceDigest, apiKey) {
  const prompt = `
너는 한국 고등학교 시험 대비용 문제 제작자다.

[입력]
과목: ${cfg.subject}
학년: ${cfg.grade}
교육과정: ${cfg.curriculum}
시험범위: ${cfg.scope}
문항 수: ${cfg.total}
객관식: 정확히 ${cfg.objectiveCount}문항
서술형: 정확히 ${cfg.descriptiveCount}문항
난이도: ${DIFFICULTY[cfg.difficulty]}

[인터넷 참고자료 탐색 결과]
${sourceDigest}

[해야 할 일]
1. 시험범위만 다루는 요약노트를 Markdown으로 작성한다.
2. 객관식 ${cfg.objectiveCount}문항, 서술형 ${cfg.descriptiveCount}문항을 정확히 만든다.
3. 객관식은 보기 5개를 제공하고, 서술형 choices는 빈 배열로 둔다.
4. 모든 문제는 새로 창작한다. 상업 문제집·유료 자료의 문장을 복제/변형 복제하지 않는다.
5. 공개 기출을 참고했더라도 숫자/문장만 바꾼 사실상 동일 문제를 만들지 않는다.
6. 각 문제에 topic을 붙이고 시험범위 밖 개념을 필요로 하지 않게 한다.
7. 정답과 간결한 해설을 반드시 포함한다.
8. sources에는 참고한 공개/공식 URL만 넣는다.
9. 난이도 기준은 체감 난이도 참고용이며 특정 교재의 실제 문항을 재현해서는 안 된다.
`;
  const text = await aiCall(cfg.provider, { prompt, schema: PAPER_SCHEMA, apiKey });
  return JSON.parse(text);
}

async function validatePaper(cfg, paper, apiKey) {
  const compact = paper.questions.map(q => ({
    id: q.id, topic: q.topic, type: q.type, question: q.question,
    choices: q.choices
  }));
  const prompt = `
너는 출제 범위 검증기다.

과목: ${cfg.subject}
학년: ${cfg.grade}
교육과정: ${cfg.curriculum}
허용 시험범위: ${cfg.scope}

아래 각 문항이 "풀이 과정에서 범위 밖 선행 개념을 요구하지 않고", 허용 시험범위 안에 완전히 들어오는지 엄격히 판정하라.
애매하면 inScope=false로 하라.

문항:
${JSON.stringify(compact, null, 2)}
`;
  const text = await aiCall(cfg.provider, { prompt, schema: VALIDATION_SCHEMA, apiKey });
  return JSON.parse(text);
}

async function regenerateInvalid(cfg, paper, invalidIds, apiKey) {
  if (!invalidIds.length) return paper;
  const invalid = paper.questions.filter(q => invalidIds.includes(q.id));
  const prompt = `
다음 시험지에서 범위 이탈로 판정된 문항만 새 문항으로 교체하라.

과목: ${cfg.subject}
학년: ${cfg.grade}
교육과정: ${cfg.curriculum}
시험범위: ${cfg.scope}
난이도: ${DIFFICULTY[cfg.difficulty]}

교체 대상:
${JSON.stringify(invalid, null, 2)}

규칙:
- 각 문항의 id와 type(objective/descriptive)은 그대로 유지한다.
- 시험범위 내부 개념만 사용한다.
- 객관식이면 보기 5개, 서술형이면 choices=[].
- 정답과 해설 포함.
- 상업 문제집의 문항을 복제하지 말고 독창적인 문항으로 생성한다.

JSON 객체 {"questions":[...]}만 반환하라.
`;
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      questions: {
        type: "array",
        items: PAPER_SCHEMA.properties.questions.items
      }
    },
    required: ["questions"]
  };
  const text = await aiCall(cfg.provider, { prompt, schema, apiKey });
  const replacements = JSON.parse(text).questions;
  const map = new Map(replacements.map(q => [q.id, q]));
  paper.questions = paper.questions.map(q => map.get(q.id) || q);
  return paper;
}

function enforceCounts(cfg, paper) {
  const objective = paper.questions.filter(q => q.type === "objective");
  const descriptive = paper.questions.filter(q => q.type === "descriptive");
  if (paper.questions.length !== cfg.total ||
      objective.length !== cfg.objectiveCount ||
      descriptive.length !== cfg.descriptiveCount) {
    throw new Error(`AI 문항 수 불일치: 전체 ${paper.questions.length}, 객관 ${objective.length}, 서술 ${descriptive.length}`);
  }
}

app.post("/api/generate", async (req, res) => {
  try {
    const apiKey = String(req.body.apiKey || "").trim();
    if (!apiKey) return res.status(400).json({ error: "API 키를 입력하세요." });

    const cfg = normalizeInput(req.body);
    if (!cfg.subject || !cfg.scope) return res.status(400).json({ error: "과목과 시험범위를 입력하세요." });

    const sourceDigest = await discoverSources(cfg, apiKey);
    let paper = await generatePaper(cfg, sourceDigest, apiKey);
    enforceCounts(cfg, paper);

    let validationLog = [];
    for (let round = 1; round <= 3; round++) {
      const aiValidation = await validatePaper(cfg, paper, apiKey);
      const aiMap = new Map(aiValidation.results.map(v => [v.id, v]));
      const invalidIds = [];

      for (const q of paper.questions) {
        const codeCheck = deterministicScopeGuard(q, cfg.scope);
        const aiCheck = aiMap.get(q.id) || { inScope: false, reason: "검증 결과 누락", detectedTopics: [] };
        const ok = codeCheck.ok && aiCheck.inScope;

        validationLog.push({
          round, id: q.id, ok,
          codeReason: codeCheck.reason,
          aiReason: aiCheck.reason,
          detectedTopics: aiCheck.detectedTopics
        });
        if (!ok) invalidIds.push(q.id);
      }

      if (!invalidIds.length) break;
      paper = await regenerateInvalid(cfg, paper, invalidIds, apiKey);
      enforceCounts(cfg, paper);

      if (round === 3) {
        return res.status(422).json({
          error: "3회 검증 후에도 범위 이탈 의심 문항이 남았습니다.",
          paper,
          validationLog
        });
      }
    }

    res.json({ config: cfg, paper, validationLog });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message || "생성 실패" });
  }
});

function paperToPlainText(data) {
  const p = data.paper;
  let out = `${p.noteTitle}\n\n[요약노트]\n${p.summaryMarkdown}\n\n[모의문제]\n`;
  for (const q of p.questions) {
    out += `\n${q.id}. [${q.type === "objective" ? "객관식" : "서술형"}] ${q.question}\n`;
    if (q.choices?.length) q.choices.forEach((c, i) => out += `   ${i+1}) ${c}\n`);
  }
  out += `\n\n[정답 및 해설]\n`;
  for (const q of p.questions) {
    out += `\n${q.id}. 정답: ${q.answer}\n해설: ${q.explanation}\n`;
  }
  if (p.sources?.length) {
    out += `\n\n[참고한 공개 자료]\n`;
    p.sources.forEach(s => out += `- ${s.title}: ${s.url}\n`);
  }
  return out;
}

app.post("/api/export/hwpx", async (req, res) => {
  try {
    const data = req.body;
    const text = paperToPlainText(data);
    const builder = new HWPXBuilder()
      .addParagraph(data.paper.noteTitle, { fontSize: 20, bold: true });

    for (const line of text.split("\n").slice(1)) {
      builder.addParagraph(line);
    }
    const bytes = writeHwpx(builder.build());
    const buffer = Buffer.from(bytes);
    res.setHeader("Content-Type", "application/vnd.hancom.hwpx");
    res.setHeader("Content-Disposition", `attachment; filename="exam-paper.hwpx"`);
    res.send(buffer);
  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: "HWPX 생성 실패. hwpx-js 버전 API가 변경되었을 수 있습니다.",
      detail: e.message
    });
  }
});

app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
