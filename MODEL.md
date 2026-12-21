# 用 Agent 建模和出图

## 快速体验

解压后打开完整版 Drawing.html，点右上角「零件与装配」。首次进入会构建法兰轴承座。右侧可拖动旋转、滚轮缩放。点「分解」查看装配关系，点零件可高亮对应实例，点空白取消。清单中重复点击同一行可轮选同种零件。分解仅影响预览。

- 尝试输入「圆周阵列改为 8 孔」「安装孔直径改为 10 mm」或「查看体积」。点选铜轴套后输入「单独生成选中件」，可单独下载轴套的 STEP 和工程图。
- 本地指令只覆盖示例和上述操作。自定义模型可点左上角的文件夹打开 JSON，或依照 AGENT.md 接入支持 Chat Completions 的服务。外部模式发送对话时会传输当前建模参数、选中实例和实测摘要。图框文件本身不发给模型。
- 后续方案在副本上累积，点「放弃」回到上一份采纳结果。首次生成的模型作为基准。首次生成也不会覆盖旧工作台的文档。取消、超时或参数错误后可以继续使用已有结果。
- 点保存或按 Ctrl+S 下载当前模型的 JSON。未采纳时下载的是正在看的方案。JSON 不含模板和对话，刷新后需重新打开模型并导入所用模板。STEP 保存装配层级、颜色和位置，STL 是装配状态的网格，不带单位和装配层级。工程图使用毫米。
- 在建模时可以返回工作台继续绘图。多个零件定义按顺序执行，每完成一个就更新画布。重型建模任务共享一个内核槽位，超时 45 秒。完成或取消后终止 Worker。渲染按需刷新，重复实例共用几何缓冲区。

## 自定义 DXF 图框

1. 用 CAD 软件打开 examples/A4.dxf。保留图框和标题栏，修改内容或另存为公司模板。也可以使用自己的毫米制图框，图元放在模型空间。
2. 在 DRAWING_VIEW 图层画一条从绘图区左下角到右上角的 LINE。矩形区域至少 80 × 75 mm，避开标题栏。输出时不保留这条辅助线。标题栏中的单行文字可包含 {{TITLE}}、{{SCALE}}、{{COUNT}}，分别对应模型名、三视图比例和实例数。给标题留足宽度。
3. 另存为 UTF-8 文本 DXF，文件最大 512 KiB。点「图纸模板」选择文件，查看工程图，确认后点 DXF 下载。一般只重新排版，投影路径缓存超过 150 万字符时会重新投影。无效模板不会替换已有结果。
4. 可用实体为 LINE、无凸度 LWPOLYLINE、CIRCLE、ARC 和水平左对齐 TEXT。导入前请将块、属性和多行文字分解为受支持的图元，删除填充、外部参照和布局对象。导入后统一使用 FRAME 图层与绘制样式。暂不支持 DWG、DWT、图纸空间或原样保留字体和线宽。

DXF 采用第三角法。正投影来自 OCCT 对最终 B-rep 的消隐结果，按公共比例排入图框。VISIBLE、HIDDEN、DIM、ISO 分别存放轮廓、隐藏线、外形尺寸与轴测示意。轴测图随空间缩放，无测量比例。小图框可能略去轴测。外形尺寸取自包围盒并按毫米标注，标注由线和文字组成。圆弧保留为 ARC，其他曲线可能离散为线段。工程图用于交流复核，未自动生成形位公差、粗糙度、螺纹及全套加工标注。下料或加工前应复核实体和公差。

## 工具接口

在源码目录安装依赖后使用 Node.js 24 运行下列命令。输出目录必须不存在，第三个参数是可选图框。标准输出给出零件清单、体积、尺寸和干涉摘要。标准错误输出进度或失败原因。调用方可用独立子进程执行并设置资源与时间上限。

```sh
npm ci --ignore-scripts
node scripts/model.mjs examples/bearing.json bearing-out examples/A4.dxf
```

完整版触发 drawing:ready 后，可信宿主可直接调用下列 API。浏览器接口和命令行使用同一套建模代码。只传 JSON，不执行模型生成的脚本。

```js
window.addEventListener('drawing:tool', ({detail}) => console.log(detail.tool, detail.detail))
const part = {
  format: 'drawing.model/1',
  title: '定位套',
  parts: [{
    id: 'Sleeve', name: '定位套', color: '#d59343',
    features: [
      {op: 'add', shape: 'cylinder', radius: 12, height: 24},
      {op: 'cut', shape: 'cylinder', radius: 6, height: 26, at: [0, 0, -1]},
      {op: 'chamfer', z: 24, size: 0.5}
    ]
  }],
  instances: [{part: 'Sleeve'}]
}
const summary = await DrawingCAD.run(part)
const step = DrawingCAD.file('step')
```

- DrawingCAD.tools() 返回工具约定。inspect() 提供当前模型、尺寸、零基选中项、审核与执行状态、清单及干涉摘要。run(model) 成功后返回摘要，失败拒绝 Promise。request(text) 走当前对话通道。cancel() 可停止本次外部等待或本窗口内核任务。file('step' | 'stl' | 'dxf') 返回当前 Blob 或 null。
- 外部通道收到 document 为 model 的请求，返回含 model 字段的完整模型对象，或使用 ui 返回 OpenUI Ask、Facts。可附加简短的 reply。宿主提供工作台控制权，只有可信代码可以接入。
- 每个零件有唯一英文 id、显示名称 name、颜色 #rrggbb 和特征序列 features。零件最多 16 种，实例最多 48 个。每种零件最多 48 个特征，展开阵列后全模型最多 160 次操作。所有零件必须放置，最终每个定义必须是单个有效实体。
- 首个特征为 add，后续可用 add、cut、intersect 合并、切除、求交。box 以底面中心为原点，size 为长宽高，可用 radius 指定竖边圆角。cylinder 使用 radius、height。extrude 将 XY 平面 points 多边形沿 +Z 拉伸 height。revolve 将 [半径, Z] 多边形绕 Z 轴完整旋转。多边形有 3 到 64 个点，首尾自动闭合。fillet 和 chamfer 用 z 选择该高度 XY 平面内的全部边，size 指定加工尺寸。
- 实例及基本体可先绕原点的 axis 轴旋转 angle 度，再沿 at 平移。axis 可为 X、Y 或 Z，默认 Z。实例的 explode 是世界坐标下的预览偏移。pattern 可用 grid 和 pitch 生成 XY 矩形阵列，或用 count 和 radius 围绕 at 等角平移副本。
- 支持静态刚体定位，暂不求解配合约束、运动或公差链。干涉检测先剔除包围盒无体积交集的实例对，再对最多 64 对执行实体求交。checks.collisions 给出零基实例下标和交叠体积，阈值为 0.000001 mm³。checks.unchecked 标明超限或计算失败的对数。接触、配合间隙和微小干涉需另行复核。
