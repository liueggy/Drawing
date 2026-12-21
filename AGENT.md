# 将 Agent 接到 Drawing

桌面版可以直接在齿轮菜单配置并确认 Chat Completions 服务，无需启动 Python。详见 [桌面指南](DESKTOP.md)。以下开发接口和 Python 适配示例供二次开发使用。

## 零件与装配

完整版的 DrawingCAD.run 接受 drawing.model/1 参数。对话中 document 为 model 时请返回完整的 model、单个 action 或 OpenUI 的 ui。选中实例的下标从零开始，未选中时为 null。详见 [建模接口和示例](MODEL.md)。

## 约束与标注

在完整模型的 mates 数组中声明初始位置关系，或使用 mates 动作替换整个列表。实例编号从 0 开始。base 为基准，target 为跟随件。沿 axis 指定的世界方向，跟随件的 to 坐标等于基准件的 from 坐标加 gap 毫米。锚点可用 min、center、max、origin。模型导入及编辑时重新求解。删除或重排实例时必须同步更新引用。

以下示例在双层支架上将上板相对支柱的垂直间距改为 2 mm，保留其他关系。

```js
const { model } = DrawingCAD.inspect()
const mates = model.mates.map(m => m.target === 5 && m.axis === 'Z' ? {...m, gap: 2} : m)
const result = await DrawingCAD.action({ type: 'mates', mates })
console.table(result.relations)
console.table(result.dimensions)
```

relations 包含实际偏移 actual。dimensions 中 overall 记录外形，hole-span 记录孔距及孔号 pair，mm 为尺寸值，text 为按精度输出的标注文字。约束求解失败时应检查错误信息、索引与基准，避免自动清空约束。由用户确认是否保留方案。

## 受限工具和视觉模型

- model 文档支持返回 {"action":{"type":"part","index":0}}、{"action":{"type":"edit","part":"Guide","feature":0,"values":{"radius":4.9}}} 或 {"action":{"type":"motion","motion":完整轨迹对象}}。edit 只允许修改已有数值与同长度数值数组。运动结构见 examples/vise.json。宿主可直接调用 DrawingCAD.action 和 DrawingCAD.scan。
- 回复只能包含一个动作或卡片，并可附上 reply。建议检查输入的 assessment、checks、motionReport、openings 与 error。完整模型不能覆盖人的 spec。提出方案之后，由人在工作台采纳或放弃。
- 使用视觉模式时，宿主收到 image 字段中的 JPEG data URL 和可选的 referenceWidth 毫米值。Python 桥接器将其拆成 text 和 image_url 两个内容块。服务必须支持多模态 Chat Completions。请先确认服务可接收相关数据。图像单独发送，不会放入后续的对话历史。

## 使用自己的模型

双击 HTML 默认离线，不包含语言模型。要连接模型，可从解压目录运行下面的启动器。它打开一个临时 Chromium 工作台，使用兼容 OpenAI Chat Completions 的接口。示例假设本机已有模型服务，请替换地址与模型名。源码用户先运行 npm run build。

```sh
python -m pip install playwright
python -m playwright install chromium
python scripts/desktop_agent.py --url http://127.0.0.1:11434/v1/chat/completions --model your-model
```

- 轻量版加 --lite。服务需要认证时，在启动进程的环境变量 DRAWING_API_KEY 中设置令牌。外部地址仅允许 HTTPS，本机回环地址也支持 HTTP。凭据由 Python 进程读取，页面中不存储密钥。
- 「外部」表示已连接适配器，发送第一条要求时才调用指定服务。每次发送包含要求和选中的对象、对应文档内容（装配参数或全部草图图元，包括隐藏层）、该文档最近六次成功交互的摘要、当前追问和可用的实测数据。审核中发消息还会发送副本和校验信息。只使用你信任、允许处理这些数据的服务。切换文档不会清除各自的对话历史，换项目可重新启动。临时窗口关闭前请保存，下载写入当前目录的 Drawing-编号 文件。
- 模型必须返回单个 JSON 对象。支持以 Ask 追问、Facts 展示说明、model 定义机械零件与装配、patch 调整示例板件、plan 修改草图或 extrude 发起拉伸。需要先画图再建模时，同时返回 plan 和 extrude。模型只能建议，看到的摘要可能出错。请检查实际几何、变更表和时间线后再采纳。
- 请求最长等候 60 秒，停止会忽略迟到的回答。已发出的 HTTP 请求可能仍在服务端计算。脚本只负责通信，未在本机启动模型。可用 python scripts/desktop_test.py 在构建后的源码目录运行本机模拟接口测试。

## 给宿主程序接入对话

页面初始化完成后会触发 drawing:ready。可由可信的宿主脚本调用 window.DrawingWorkspace.connect，注册一个异步函数。下面的示例在装配视图先追问，再按用户的选择返回一份提案。返回的函数可断开适配器。独立页面只允许一个对话适配器。

```js
const disconnect = DrawingWorkspace.connect(async (request, signal) => {
  if (request.document !== 'assembly') {
    return {ui: 'root = Facts("草图", ["这个示例只处理装配"])'}
  }
  const {selection, model, text, answerTo} = request
  if (selection.id === 'pcb') {
    return {ui: 'root = Facts("主控板", ["厚度固定为 1.6 mm"])'}
  }
  if (!answerTo || !['加厚 0.5 mm', '加厚 1 mm'].includes(text)) {
    return {ui: 'root = Ask("增加多少？", ["加厚 0.5 mm", "加厚 1 mm"])'}
  }
  const key = selection.id
  return {patch: {[key]: model[key] + (text === '加厚 1 mm' ? 1 : 0.5)}}
})
```

实际适配器可把 signal 传给 fetch。OpenUI 采用 Thesys 官方 @openuidev/lang-core 解析，Drawing 将受支持的组件映射为本地控件。DrawingWorkspace.schema() 提供组件定义。ui 只接受一个 root 语句，标题和 1 到 6 个选项或说明均为 JSON 字符串，每项最多 140 字符。点选 Ask 会回传选项文本及 answerTo 中的原始要求、问题与选项。卡片不能运行脚本、发出网络请求或自动采纳方案。不要向页面注入模型生成的代码。

- assembly 请求含 text、selection、revision、model、original、pending、history 和 answerTo。selection.id 是 cover、pcb 或 base。model 表示提案或当前装配，original 表示已提交的装配。返回的 patch 是相对 model 需要修改的字段，值为绝对毫米数。支持 width、depth、radius、gap、hole、inset、cover、base。也可直接读取 DrawingAssembly.inspect()，调用 DrawingAssembly.propose({width:120}, revision, '调整宽度') 预览。
- sketch 请求中 selection 为图元下标，未选中为 -1，另有 format、entities、blocked、revision。用 plan 返回下文的 drawing.plan/1 任务。也可返回 `{"extrude":{"thickness":3,"radius":0}}` 拉伸整张草图，包含隐藏的轮廓和开孔。仅在无旧结果时自动生成，已有结果时由用户确认重新生成。所有返回均可附带简短 reply。装配与草图各自维护历史，收到过期版本或选中对象不匹配的回答会拒绝执行。
- 操作上限由 Rust 校验。装配宽 80–160，深 54–100，圆角 1–10，孔边距 6–10，孔径 2–5，上盖厚 1–6，底板厚 1–8，层间距 8–24，单位为 mm。其余参数请参阅草图协议。

## 先画图，再拉伸并复核

草图对话适配器可以在同一轮返回 plan 和 extrude，指定目标尺寸时可加 expectedSize。工作台在草图副本完成后拉伸，当前页面最多同时运行一个实体计算任务。等待审核期间可以切换到装配窗口。放弃会终止当前方案的 Worker 并释放临时实体。

浏览器支持导入、下载和重新执行 [完整安装板任务](examples/mount-task.json)。浏览器 API 使用带 format 的任务文件。模型回复只需返回 plan、extrude、可选的 expectedSize 和 reply。下面的代码针对默认面板的矩形窗口，仅供可信宿主调用。

```js
const {entities, revision} = DrawingAgent.inspect()
const windowCut = entities[5]
if (windowCut?.kind !== 'rect' || windowCut.layer !== 1) throw Error('请先加载默认面板')
DrawingAgent.run({
  format: 'drawing.task/1',
  plan: {
    format: 'drawing.plan/1',
    title: '面板开窗',
    steps: [{
      label: '窗口宽度调整到 48 mm',
      command: {op: 'replace', index: 5, entity: {...windowCut, a: 48}}
    }]
  },
  extrude: {thickness: 4, radius: 3},
  expectedSize: [120, 70, 4]
}, revision)
```

- expectedSize 表示最终实体沿 X、Y、Z 三轴的包围盒尺寸，单位 mm。缺省时只检查实体有效性并报告实测值。指定后，任一轴实测绝对偏差超过 0.01 mm 就阻止采纳。模型给出的目标也需要人工确认。
- DrawingAgent.status() 的 build 字段区分 waiting、checking、ready、failed、mismatch 和 dirty。state 在建模时为 checking，检查未通过或参数已修改时为 blocked，允许采纳时为 review。回看步骤不触发再次建模。
- 审核中继续提问时，review 带有提案标识 token、初始要求 request、当前拉伸参数 extrude、状态 state、目标 expectedSize 和警告 warning。entities 代表预览副本，selection 为 -1。此时只接受 ui 或完整 extrude 参数，不能替换绘图计划或修改目标。后到的旧回复会被忽略。
- measured 携带当前版本最近一次有效实体的 size、volume、operations 和 redundant，单位为 mm、mm³ 和次数。审核时它对应当前副本，目标不符时仍会提供实测值。未建模、参数已变或计算失败时为 null。只在用户提问时发送这些数据。
- 原生 CLI 的 apply 和流式输入继续使用 drawing.plan/1。要在命令行分步执行，请先提取任务内的 plan，再运行草图与实体命令。含 extrude 的组合任务由浏览器工作台执行。

### 加工参数

`drawing.task/1` 和模型回复均可在 extrude 中加入以下可选字段。单位为毫米，示例表示顶面外缘做 C1 倒角，仅给最终草图的第 2 个图元加工 Ø8、深 2 的平底沉孔。

```json
{"extrude":{"thickness":5,"radius":6,"chamfer":1,"counterbore":{"index":1,"diameter":8,"depth":2}}}
```

- index 是执行完 plan 后的零基图元下标，必须指向开孔层的圆。省略 index 会加工全部圆孔，要求同径。单孔目标在草图版本改变后不会自动沿用。不要把旧下标映射到已增删图元的草图。
- 审核中修改时返回完整 extrude，保留不变的参数。去掉 counterbore 可取消沉孔，chamfer 设为 0 可取消倒角。measured.counterbore 包含 count、through、diameter、depth、floor 和可选 index，floor 是板厚减去沉孔深度。operations 统计草图开孔操作，沉孔另按 count 统计。
- 用命令行复现时，`node scripts/solid.mjs mount.drawing mount-finished 5 6 examples/mount-finish.json` 的最后一项仅含 chamfer 和 counterbore。生成的 part.svg 在三视图下方附加 A–A 剖面，沿第一个目标孔中心与 XZ 平面平行。SVG 用于审核，STEP 保留三维实体。

## 体验草图计划

点击「二维草图」，选择「预览」。内置任务用 10 步生成一块 100 × 60 mm 显示屏安装板，四角开直径 3.2 mm 的孔，孔心离相邻边 7 mm。最后将窗口从 40 × 22 mm 调整为 44 × 22 mm，删除临时中心线。这里只画二维轮廓，实际装配前请核对孔径、装配间隙和材料。

- 时间线中高亮的行是刚执行的步骤。蓝色虚线表示下一步几何，靛蓝色表示新图元，橙色表示修改，红色虚线提示旧轮廓或待移除图元。结束时只展示最终几何。
- 三档速度的目标步间隔为 1800、900 和 120 毫秒，实际间隔受浏览器调度影响。暂停后可单步前进。点击左侧步骤或拖动进度滑杆能跳到指定步骤，滑至最左端查看原图，最右端检查最终结果。只有到达最后一步且输入已结束才可应用。切到工程图或装配会暂停回放，切回草图可继续。
- 预览期间仍能平移、缩放和适应窗口。原草图暂时只读，取消、关闭或刷新都会丢弃未应用的步骤。点击「采纳方案」一次性替换草图，Ctrl/Cmd+Z 整批撤销。采纳后请手动保存 .drawing 文件。
- 使用助手标题旁边的文件夹按钮导入 JSON 任务，下载按钮可保存任务，回转箭头恢复示例任务。
- 手动编辑和自动化共用 Rust 的图元校验与命令执行。当前只支持一份活动的草图预览，默认本地模式不会向外部服务传输设计。

## 生成实体

应用预览后，在「二维草图」点击「拉伸」生成 STEP、STL 和三视图 SVG。也可让本地 Agent 先执行 Rust 的 apply 命令，再调用 `node scripts/solid.mjs mount.drawing mount-output 3 0`。后者需要源码和 npm 依赖，成功后输出 JSON 摘要及 part.step、part.stl，投影成功时还会生成 part.svg。命令行的草图回放与实体导出分开执行，外部任务无法通过草图文件提供脚本或写入路径。

## 文件协议 drawing.plan/1

完整任务见 [mount.json](examples/mount.json)。下面的任务只追加一个圆，不清空原图。

```json
{
  "format": "drawing.plan/1",
  "title": "追加安装孔",
  "steps": [
    {
      "label": "在原点开直径 3.2 mm 的孔",
      "command": {
        "op": "add",
        "entity": {"kind":"circle","layer":1,"x":0,"y":0,"a":1.6,"b":0}
      }
    }
  ]
}
```

| op | 其他字段 | 作用 |
| --- | --- | --- |
| add | entity | 在末尾添加图元 |
| replace | index, entity | 替换指定图元 |
| remove | index | 移除指定图元 |
| clear | 无 | 清空当前草图副本 |

index 从 0 开始，以执行到当前步时的图元顺序为准。删除会使后面的索引前移。任务文件不绑定原始文档，应用前请核对目标，尤其是按索引修改的任务。重复运行 add 会继续追加。

所有图元都包含 kind、layer、x、y、a、b。单位为毫米，Y 轴向上。line 的 x、y 是起点，a、b 为终点。rect 用左下角和正宽高。circle 用圆心和正半径 a，b 固定为 0。图层编号 0、1、2 分别代表轮廓、开孔、辅助线。浏览器会拒绝修改隐藏或锁定的图层。命令行的输入文件没有图层锁定信息。

任务最多 512 KiB，1 到 256 步。标题与每个步骤名称为 1 至 80 个字符，不能全为空白或含控制字符。任一步结束时最多 1000 个图元。命令不支持脚本、网络请求或本地文件路径。完整任务先在副本上全部验证，再开始预览。流式输入拒绝非法步骤，保留已接收的合法前缀，需要补发修正步骤或取消。

## 页面内接口

在已加载 Drawing 的同一页面中使用。以下示例演示逐条发送，finish 只表示输入结束，仍需在画布确认。

```js
const api = window.DrawingAgent
const snapshot = api.inspect()
const stream = api.connect('中心安装孔', snapshot.revision)
stream.send({
  label: '绘制圆孔',
  command: {op:'add',entity:{kind:'circle',layer:1,x:0,y:0,a:1.6,b:0}}
})
stream.finish()
```

- inspect() 返回已提交草图的副本，含 format、entities、revision 和 blocked。blocked 为不可编辑图层的位掩码。revision 在本页修改、撤销或重做后递增，重新加载页面后重置。
- run(plan, revision) 预览完整任务。connect(title, revision) 返回带 send(step) 和 finish() 的命令流。两者均拒绝旧版本或并发写入。已取消、已结束的流不能再次发送命令。
- pause()、resume()、cancel() 控制当前任务。seek(n) 暂停并查看前 n 步执行后的图形，n 从 0 到当前已接收的步数。status() 返回 state、step、total 和 revision。state 取 idle、waiting、playing、paused、checking、blocked、review。step 为实际执行步数，total 是目前收到的总步数。监听 window 的 drawing:agent 事件，从 event.detail 读取同样的状态。界面刷新可能多次通知同一步。
- 只有用户在界面点击「采纳方案」才会提交预览。页面接口仅供可信调用方使用，能够执行任意页面脚本的调用方也能直接控制网页。

## 本地进程接入

可选的 Python 示例会启动一个临时 Chromium 窗口，将本地 HTML 作为页面响应。无需监听端口。只使用离线工作台时不需要安装 Python 或 Playwright。

```sh
python -m pip install playwright
python -m playwright install chromium
python scripts/live_agent.py --plan examples/mount.json
```

不带 --plan 时从标准输入逐行接收 UTF-8 JSON，每行是一个包含 label 和 command 的步骤对象。每次发送后刷新输出，关闭标准输入表示结束。程序将接收时的执行进度以 JSON 输出到标准输出。窗口内点击「保存」或「导出」会把下载写入当前工作目录下新建的 Drawing-编号 文件，临时浏览器关闭后不会保留缓存。可用 --html 指定构建产物的位置。

```sh
printf '%s\n' '{"label":"中心孔","command":{"op":"add","entity":{"kind":"circle","layer":1,"x":0,"y":0,"a":1.6,"b":0}}}' | python scripts/live_agent.py
```

只需无界面批处理时使用 Rust 命令行。以下命令从空图执行任务并导出 DXF。将短横线换为已有 .drawing 草图路径可在其副本上执行。输出必须是新文件。桌面体验包中的 Linux 可执行文件为 ./drawing-linux-x86_64。

```sh
./target/release/drawing apply - examples/mount.json mount.drawing
./target/release/drawing sketch mount.drawing mount.dxf
```
