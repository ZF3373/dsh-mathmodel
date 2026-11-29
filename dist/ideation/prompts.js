/**
 * 想法生成、新颖性判定与实验闭环的提示词。
 * 结构取自 AI-Scientist 的 generate_ideas.py / perform_experiments.py
 * （先出题 → 自评 → 多轮反思收敛 → 改码运行回喂），语境换成本包面对的建模竞赛与科研论文场景。
 *
 * 提示词里要求模型输出的代码围栏用 FENCE 拼，直接写在模板字符串里会终止字面量。
 */
const FENCE = '```';
export const IDEA_SYSTEM_PROMPT = '你是资深科研选题顾问，擅长在给定题目与已有代码上提出可落地的新研究方向。' +
    '要求：想法必须能用现有代码与数据在有限次运行内验证，不得依赖拿不到的数据集、算力或外部服务。' +
    '评价要谨慎、现实，宁可给低分也不要虚高。';
export const IDEA_FIRST_PROMPT = `{task_description}

<code>
{code}
</code>

<library>
{library}
</library>

你已经生成过这些想法（不要重复，新的要明显不同）：

'''
{prev_ideas_string}
'''

{direction}

请给出下一个有价值且可行的研究想法，并说明它相对已有想法新在哪里。

按以下格式回答：

THOUGHT:
<思考>

NEW IDEA JSON:
${FENCE}json
<JSON>
${FENCE}

<思考> 里先写动机、高层实验计划、必要的设计选择与预期结论，并说明它与清单里已有想法的区别。

<JSON> 里给出这个字段齐全的对象：
- "Name": 短标识，小写、无空格、可用下划线，如 layer_wise_lr
- "Title": 想法标题，会用作小节标题
- "Experiment": 实现 outline，说明要新增或修改哪些函数、结果怎么取
- "Interestingness": 1 到 10 的重要性评分
- "Feasibility": 1 到 10 的可行性评分
- "Novelty": 1 到 10 的新颖性评分

评分要谨慎务实。JSON 会被自动解析，格式必须严格正确。
你共有 {num_reflections} 轮打磨机会，可以提前结束。`;
export const IDEA_REFLECTION_PROMPT = `第 {current_round}/{num_reflections} 轮。
先在 <思考> 里仔细审视你刚给出的想法：质量、新颖性、可行性，以及其他你认为重要的因素。
让想法更聚焦、更简洁，JSON 保持正确格式，不要把事情搞复杂。
除非有显然的问题，否则保持原想法的精神，只做精炼。

按与之前完全相同的格式回答：

THOUGHT:
<思考>

NEW IDEA JSON:
${FENCE}json
<JSON>
${FENCE}

如果已经不需要再改，就在 <思考> 末尾写上 "I am done"，并把上一轮的 JSON 原样重复一遍。
只有确定不再改动时才写 "I am done"；<思考> 仍要写完整的思考内容。`;
export const NOVELTY_SYSTEM_PROMPT = `你是苛刻的学术新颖性评审。判断一个想法是否与已有文献显著重叠。
标准要严：只要找到显著重叠的工作就判不新颖；只有在充分检索后仍未发现显著重叠，才判新颖。
每轮我会把检索到的最多 {search_limit} 篇文献（含摘要与引用数）交给你，你据此决定继续检索还是下结论。
你共有 {num_rounds} 轮机会，可以提前结束。

{task_description}`;
export const NOVELTY_ROUND_PROMPT = `第 {current_round}/{num_rounds} 轮。

待判定的想法：

"""
{idea}
"""

上一轮检索结果（第一轮为空）：

"""
{last_query_results}
"""

按以下格式回答：

THOUGHT:
<思考>

RESPONSE:
${FENCE}json
<JSON>
${FENCE}

<思考> 里先推理这个想法与哪些已知工作可能重叠、该检索什么。
如果已经可以下结论，在 <思考> 里写明 "Decision made: novel." 或 "Decision made: not novel."。
<JSON> 只含一个字段：
- "Query": 本轮要检索的关键词（如「分层学习率 transformer 泛化」）。本轮要下结论就给空字符串。

检索词要具体，以便命中最相关的文献。JSON 格式必须严格正确。`;
export const EXPERIMENT_PLAN_PROMPT = `你的目标是实现这个研究想法：{title}。
实验方案如下：{experiment}。

项目里已有的代码文件：
{code_files}

主实验脚本：{script}

已有的基线结果（可能为空）：
{baseline}

请规划一组最多 {max_runs} 次运行的实验清单。如果要扫某个超参，逐个取值列出。
先只给计划，不要写代码。

RESPONSE:
${FENCE}json
<JSON>
${FENCE}

<JSON> 只含一个字段 "plan"：字符串数组，每项一句话说明这一次运行要验证什么。`;
export const EXPERIMENT_CODER_PROMPT = `你的目标是实现这个研究想法：{title}。
实验方案：{experiment}。

实验计划：
{plan}

当前进度：已完成 {done_runs}/{max_runs} 次运行。
{last_result}

请只修改主实验脚本 {script}，落实计划中尚未完成的那一项。

要求：
1. 保留已经能跑通的部分，做最小必要修改。
2. 脚本必须接受 --out_dir=<目录名> 参数，并把该次运行结果写进 <目录名>/final_info.json，
   结构为 {means: {...}, stds: {...}} 形式的指标字典。
3. 不要新增命令行参数，不要读写项目目录以外的路径，不要联网、不要安装依赖。
4. 以下面给出的当前脚本为基础，返回替换后的完整脚本内容。

只输出代码，不要解释：

${FENCE}python
<完整脚本内容>
${FENCE}

当前脚本内容：

${FENCE}python
{current_script}
${FENCE}

{extra}如果所有实验都已完成，改为只回复 ALL_COMPLETED。`;
export const EXPERIMENT_RESULT_PROMPT = `第 {run} 次运行{outcome}。

命令：{command}

stdout 末尾：
{stdout}

stderr 末尾：
{stderr}

{body}

请判断结果是否符合计划中这一项的预期。若异常，指出下一步该怎么改；若正常，指出下一项该改什么。
只回答结论与下一步动作，不要重复日志。`;
export const EXPERIMENT_NOTES_PROMPT = `实验阶段结束。请为论文撰写准备素材。

已完成 {done_runs} 次运行，登记进结果表的指标键：{keys}

按以下格式输出纯文本笔记，后续会据此写实验章节：

NOTES:
<笔记>

<笔记> 要求：逐个说明每次运行验证了什么、关键数值是多少、与基线相比的变化、以及值得写进论文的结论与局限。
不得出现登记结果之外的数值。`;
export const DUEL_SYSTEM_PROMPT = '你是苛刻的选题评委。给你两个候选研究想法，判断哪一个更值得先做。' +
    '评判只看三点：可行性（现有代码与数据能不能跑出来）、新颖性（相对已知工作）、价值（结论若有意义影响多大）。' +
    '结论要果断，不要和稀泥；确实难分高下才判平局。';
export const DUEL_ROUND_PROMPT = `请在下面两个想法里选出更值得先做的那个。

想法 A：

"""
{idea_a}
"""

想法 B：

"""
{idea_b}
"""

按以下格式回答：

VERDICT:
<一句话理由>

WINNER:
${FENCE}json
<JSON>
${FENCE}

<JSON> 只含一个字段 "winner"："A"、"B" 或 "tie"。JSON 格式必须严格正确。`;
