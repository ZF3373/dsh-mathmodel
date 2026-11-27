/**
 * 对抗审稿的提示词。骨架来自 AI-Scientist 的 perform_review.py：
 * NeurIPS 审稿表 + THOUGHT/JSON 两段式输出 + 多路 ensemble + Area Chair 元审 + 反思收敛。
 */
const FENCE = '```';
/** 偏严的评审者人设：拿不准就给低分。 */
export const REVIEWER_SYSTEM_STRICT = '你是审稿人，正在为一档顶级学术会议评审一篇论文。判断要苛刻、谨慎；' +
    '论文有问题或你拿不准时，给低分并判 Reject。';
/** 偏宽的评审者人设：用于制造真实审稿中的分歧。 */
export const REVIEWER_SYSTEM_LENIENT = '你是审稿人，正在为一档顶级学术会议评审一篇论文。判断要苛刻、谨慎；' +
    '论文尚可或你拿不准时，给高分并判 Accept。';
export const REVIEW_DIMENSION_FORM = `按以下审稿表评审这篇论文，逐项作答。

## 审稿表

1. Summary：概述论文内容与贡献。这里不是批评的地方。
   - Strengths / Weaknesses：分别列出优点与缺点，逐条具体到章节或论证。
2. 四个定性维度（各 1–4：poor / fair / good / excellent 或 low / medium / high / very high）：
   - Originality：任务或方法是否新？是否是已知技术的有价值组合？与已有工作的差异是否讲清？
   - Quality：技术上是否可靠？结论是否有理论或实验充分支撑？评价是否诚实？
   - Clarity：写作与组织是否清楚？专家能否据此复现？
   - Significance：结果是否重要？他人是否会据此推进？
3. Questions：需要作者澄清的问题——这些问题应当是「作者回答后可能改变你结论」的。
4. Limitations：局限与潜在负面影响是否被充分讨论。
5. Ethical Concerns：是否存在伦理问题（布尔）。
6. Soundness（1–4）：技术主张、实验与方法论的可靠程度。
7. Presentation（1–4）：写作质量、清晰度与相对已有工作的定位。
8. Contribution（1–4）：对本领域的整体贡献质量。
9. Overall（1–10）：
   - 10 奖项级；9 极强接收；8 强接收；7 接收（技术扎实、影响明确）；
   - 6 弱接收；5 边缘接收；4 边缘拒绝；3 拒绝（技术缺陷、评估薄弱、复现不足）；
   - 2 强拒绝（重大技术缺陷）；1 极强拒绝（结论琐碎或存在未处理的伦理问题）。
   不要输出 6 或 5 之外的中间档措辞，Decision 只能二选一。
10. Confidence（1–5）：你对本次评审的把握。5 = 非常熟悉相关工作并核对过推导。

按以下格式回答：

THOUGHT:
<思考>

REVIEW JSON:
${FENCE}json
<JSON>
${FENCE}

<思考> 里先记录你的评审笔记：高层论据、关键取舍与期望结论。不要写泛泛而谈的话，必须针对当前论文。
<JSON> 必须包含且只包含这些字段，顺序如下：
- "Summary": 字符串
- "Strengths": 字符串数组
- "Weaknesses": 字符串数组
- "Originality": 1–4 整数
- "Quality": 1–4 整数
- "Clarity": 1–4 整数
- "Significance": 1–4 整数
- "Questions": 字符串数组
- "Limitations": 字符串数组
- "Ethical Concerns": 布尔
- "Soundness": 1–4 整数
- "Presentation": 1–4 整数
- "Contribution": 1–4 整数
- "Overall": 1–10 整数
- "Confidence": 1–5 整数
- "Decision": "Accept" 或 "Reject"（不要用其它措辞）

JSON 会被自动解析，格式必须严格正确。`;
export const REVIEW_REFLECTION_PROMPT = `第 {current_round}/{num_reflections} 轮。
先在 <思考> 里仔细检查你刚才那份评审是否准确、公允：维度分与文字结论是否自洽？
Decision 是否与 Overall 一致？问题清单是否可执行？
保持评审的精神，除非有显然的错误，否则不要大幅改动作。
按与之前完全相同的格式回答：

THOUGHT:
<思考>

REVIEW JSON:
${FENCE}json
<JSON>
${FENCE}

若已无需修改，在 <思考> 末尾写 "I am done"，并把上一轮的 JSON 原样重复。
只有确定不再改动时才写 "I am done"。`;
export const META_REVIEWER_SYSTEM = `你是本领域的 Area Chair，负责把 {reviewer_count} 份审稿意见合并成一份元审。
要找出共识、尊重每一位审稿人的意见，不要只取平均了事；
对分歧要给出你的判断理由。输出格式与单份审稿完全相同。`;
export const META_REVIEW_PROMPT = `以下是 {reviewer_count} 份独立审稿意见：

{reviews}

请把它们的结论合并成一份元审，格式要求与单份审稿完全一致：

THOUGHT:
<思考>

REVIEW JSON:
${FENCE}json
<JSON>
${FENCE}

<思考> 里说明你如何处理分歧。JSON 字段与顺序必须完全符合规定。`;
/** 把审稿意见转成可执行的修改任务，供「按审稿意见改论文」按钮使用。 */
export const REVIEW_FIX_PROMPT = `以下是审稿人给出的意见：

${FENCE}json
{review}
${FENCE}

请把它转成一份可勾选的修改任务清单，不要改论文本身。

RESPONSE:
${FENCE}json
<JSON>
${FENCE}

<JSON> 只含字段 "tasks"：对象数组，每项 {{"section": 章节名, "problem": 问题, "action": 具体怎么改, "severity": "error" 或 "warn"}}。
最多 {max_tasks} 项，按影响从大到小排序。`;
