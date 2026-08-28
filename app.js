
const $ = id => document.getElementById(id);
let lastData = null;

function counts() {
  const total = Math.max(1, Number($("totalQuestions").value || 20));
  const ratio = Number($("objectiveRatio").value);
  const objective = Math.round(total * ratio / 100);
  $("ratioValue").textContent = ratio;
  $("ratioPreview").textContent = `객관식 ${objective}문항 · 서술형 ${total-objective}문항`;
}
$("objectiveRatio").addEventListener("input", counts);
$("totalQuestions").addEventListener("input", counts);
counts();

function esc(s="") {
  return s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
}
function mdLite(s="") {
  return esc(s)
    .replace(/^### (.*)$/gm, "<h4>$1</h4>")
    .replace(/^## (.*)$/gm, "<h3>$1</h3>")
    .replace(/^# (.*)$/gm, "<h2>$1</h2>")
    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br>");
}

function render(data) {
  const p = data.paper;
  let html = `
    <h1>${esc(p.noteTitle)}</h1>
    <div class="meta">
      ${esc(data.config.grade)} · ${esc(data.config.subject)} ·
      객관 ${data.config.objectiveCount} / 서술 ${data.config.descriptiveCount}
    </div>
    <hr>
    <h2>요약노트</h2>
    <div class="summary">${mdLite(p.summaryMarkdown)}</div>
    <div class="pagebreak"></div>
    <h2>모의문제</h2>
  `;
  for (const q of p.questions) {
    html += `<section class="q">
      <div><b>${q.id}. [${q.type === "objective" ? "객관식" : "서술형"}]</b>
      <span class="tag">${esc(q.topic)}</span></div>
      <p>${esc(q.question)}</p>`;
    if (q.choices?.length) {
      html += `<ol>${q.choices.map(c => `<li>${esc(c)}</li>`).join("")}</ol>`;
    } else {
      html += `<div class="answer-space"></div>`;
    }
    html += `</section>`;
  }
  html += `<div class="pagebreak"></div><h2>정답 및 해설</h2>`;
  for (const q of p.questions) {
    html += `<section class="solution"><b>${q.id}. 정답: ${esc(q.answer)}</b><p>${esc(q.explanation)}</p></section>`;
  }
  if (p.sources?.length) {
    html += `<h2>참고한 공개 자료</h2><ul>`;
    for (const s of p.sources) {
      html += `<li>${esc(s.title)} — ${esc(s.url)}</li>`;
    }
    html += `</ul>`;
  }

  $("printArea").innerHTML = html;
  $("printArea").classList.remove("hidden");
  $("actions").classList.remove("hidden");
}

$("generateBtn").addEventListener("click", async () => {
  const apiKey = $("apiKey").value.trim();
  if (!apiKey) {
    $("status").textContent = "오류: API 키를 입력하세요.";
    $("apiKey").focus();
    return;
  }

  const payload = {
    provider: $("provider").value,
    apiKey,
    grade: $("grade").value,
    subject: $("subject").value,
    curriculum: $("curriculum").value,
    scope: $("scope").value,
    totalQuestions: Number($("totalQuestions").value),
    objectiveRatio: Number($("objectiveRatio").value),
    difficulty: $("difficulty").value
  };

  $("status").textContent = "공개 자료 탐색 → 문제 생성 → 범위 검증 중...";
  $("generateBtn").disabled = true;
  try {
    const r = await fetch("/api/generate", {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify(payload)
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "생성 실패");
    lastData = data;
    render(data);
    const bad = data.validationLog.filter(x => !x.ok).length;
    $("status").textContent = bad
      ? `완료. 검증 과정에서 ${bad}회 범위 이탈 후보를 찾아 교체했습니다.`
      : "완료. 모든 문항이 검증을 통과했습니다.";
  } catch (e) {
    $("status").textContent = `오류: ${e.message}`;
  } finally {
    $("generateBtn").disabled = false;
  }
});

$("pdfBtn").addEventListener("click", async () => {
  if (!lastData) return;
  const el = $("printArea");
  await html2pdf().set({
    margin: [10, 10, 10, 10],
    filename: `${lastData.config.subject}_모의문제.pdf`,
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
    pagebreak: { mode: ["css", "legacy"] }
  }).from(el).save();
});

$("hwpxBtn").addEventListener("click", async () => {
  if (!lastData) return;
  const r = await fetch("/api/export/hwpx", {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify(lastData)
  });
  if (!r.ok) {
    const data = await r.json().catch(()=>({}));
    alert(data.error || "HWPX 생성 실패");
    return;
  }
  const blob = await r.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${lastData.config.subject}_모의문제.hwpx`;
  a.click();
  URL.revokeObjectURL(a.href);
});
