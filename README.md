# Drawing 图灵 · 0.5.0

面向桌面端的人机协作设计工作台。左侧与 Agent 对话、看差异、做决定，右侧查看模型与图纸。建议窗口至少为 1024 × 720。应用保留桌面并排布局，推荐 1440 × 900。

## 先体验一次协作

解压体验包，保留 Drawing-OCCT.js 和两个 HTML 在同一文件夹中。用桌面浏览器打开 Drawing.html。首次进入会展示一份标注为示例的装配提案。如果浏览器已保存装配草稿，会优先恢复草稿。

1. **指定对象**。在右侧点击底板、底板标注或工程树中的底板。左下角输入框上方会显示「底板」。
2. **交流**。输入「加厚一点」，按回车。看左侧的 OpenUI 追问，选择「加厚 0.5 mm」。也可直接输入「底板厚度改为 4 mm」或「宽度改为 120 mm，层间距增加 2 mm」。快捷建议会先填入输入框，按回车发送。
3. **复核**。用右上角「原版 / 提案」对比，切到工程图复核尺寸，或点「微调」输入精确值。同一份提案内的改动会累积，左侧列出相对原版的全部变化。若只想试自己的要求，先放弃示例。
4. **决定**。「采纳方案」后可保存、导出，也能一次撤销整批变更。「放弃」恢复原版。浏览器刷新会丢弃未采纳提案和对话记录。无提案时手动修改参数会直接写入当前项目。
5. **体验草图**。点击「二维草图」，在右侧点选一个圆，输入「直径改为 5 mm」或「移动」。在预览副本中查看结果。点「手动编辑」可切换到传统编辑方式，再点「二维草图」回到协作模式。

默认本地模式只处理预设指令，无需网络或模型。可修改传感器装配的八个尺寸，移动、删除或调整选中的草图图元。内置 Rust 负责几何校验与草图命令，拉伸通过 Replicad 调用 Open CASCADE。**可选模型服务**支持更自由的表达与多轮追问，启动方法和传输数据见 [AGENT.md](AGENT.md)。本版由人确认提交与下载。可对草图输入「拉伸」选择厚度，或输入「拉伸 5 mm，圆角 2 mm」。首次会自动计算，有旧结果时需确认替换。拉伸针对整张草图，包含隐藏的轮廓和开孔。请自行核对模型建议。

## 运行环境


- 完整版支持旋转查看装配和新生成的零件。低内存设备可用 Drawing-2D.html，保留拉伸和 STEP、STL 导出，关闭三维预览。
- 仅需要二维绘制或旧版板件功能时，可以单独复制 HTML。只有点击「生成实体」才加载约 9.7 MiB 的 Drawing-OCCT.js。请只使用可信构建生成的配套文件。
- 需要 WebAssembly、Worker 和现代浏览器的流式解压支持。三维预览需要 WebGL 2。若浏览器禁用本地文件或 Worker，可把 HTML 和 Drawing-OCCT.js 单独放在一个目录，进入该目录运行 `python -m http.server 8000 --bind 127.0.0.1`，再访问 `http://127.0.0.1:8000/Drawing.html` 或轻量版。

### 将草图变成零件

1. 打开「二维草图」。可以先用内置面板，也可在左侧预览并采纳显示屏安装板任务。
2. 在轮廓层保留一个矩形或圆。开孔层支持矩形、圆形通孔和边缘缺口。辅助线层忽略。隐藏与锁定只控制显示和编辑，**拉伸会包含隐藏的轮廓与开孔**。开放线段请移到辅助线层。
3. 点击「拉伸」，设置厚度和外圆角半径，点击「生成实体」。例如，内置面板可试 5 mm 厚、6 mm 外圆角。圆形轮廓将外圆角设为 0。零件从 Z=0 向正 Z 拉伸。厚度 0.1–1000 mm，外圆角须小于矩形短边的一半，非零半径最小为 0.01 mm。
4. 计算时可关闭窗口继续编辑，从「任务」查看进度或取消。每次按提交时的草图计算，一次运行一个实体任务，可与原有板件导出同时执行。超时 45 秒自动终止。这里只保留最近一次成功结果，参数变化会提示重新生成。
5. 生成后可直接下载 STEP 实体和二进制 STL 网格。完整版支持旋转、缩放、复位。STL 导入时选毫米，体积由精确实体计算。实体和拉伸参数目前未写入 .drawing，请分别保存草图和导出文件。

内置面板的两个同心圆均位于开孔层，内圆不会重复扣除体积。界面会提示冗余开孔。每次最多处理 128 个开孔，只接受最终得到一个有效实体的情况。当前未处理任意闭合折线、约束求解、盲孔、多实体装配和加工验证。生产前请进行专业审图。

### Agent 实时绘图

进入「二维草图」，选择「预览」或「单步」查看显示屏安装板的绘制过程。点击「采纳方案」才会替换当前草图，Ctrl/Cmd+Z 整批撤销。也可导入 JSON 任务或从外部 Agent 逐条接收命令。接入方式、任务格式与保护范围见 [AGENT.md](AGENT.md)。

### 二维草图

点击「二维草图」进入独立文档，点「手动编辑」显示完整工具。默认载入带开孔的面板样例，点击「新建」清空，点击「恢复示例」重新载入。两项操作都能撤销。样例文件在 examples/panel.drawing 中。

- 选择直线、矩形或圆，拖动或依次指定两点。直线绘制时按住 Shift 限制水平或垂直方向。画圆先定圆心，再定半径。按 Esc 回到选择。
- 单击轮廓或图元列表选中对象，拖动轮廓或中心点平移。拖动角点、端点或圆周点调整几何。右侧属性可输入精确数值，坐标原点按图中两条轴线交点确定，Y 轴向上。键盘方向键微调，Shift 配合方向键移动十倍距离。
- 在左侧选定新图元的绘制图层。三个固定层对应 OUTLINE、CUT、GUIDE，均可隐藏或锁定。改变已有图元的图层用右侧「所属图层」。辅助线是普通直线，不自动构成约束。
- 捕捉支持 0.5、1、2、5、10 mm 网格，以及端点、中心和中点。按住 Alt 临时跳过。画布缩得较小时会简化网格显示。滚轮缩放，右键或平移工具拖动视图。
- 快捷键包括 V 选择、L 直线、R 矩形、C 圆、H 平移、S 捕捉、F 适应窗口、Ctrl/Cmd+D 复制、Delete 删除、Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做。
- 「保存」下载当前完整草图，包括隐藏图元。图层锁定、可见性、视图和捕捉设置仅在当次会话有效。「导出」直接下载可见图层的 DXF，矩形为闭合多段线，圆为原生圆。若不需要辅助线，请先隐藏该层。
- 支持最多 1000 个图元，保留最近 60 次草图修改。草图和装配的历史、自动保存及 .drawing 文件独立，打开文件会切换到对应文档。建议关闭页面前手动保存。

### 参数化板件与工程图

1. 在工程树中选择板件。点击工作窗口右上角的图层图标打开工程树，用「微调」打开属性。
2. 输入尺寸后按回车。宽度、深度、圆角、安装孔和层间距会在三件之间联动。主控板厚度固定为 1.6 mm。层间距为相邻两板表面的净距，分解滑块只影响预览。
3. 在三维画布中拖动旋转、右键平移、滚轮缩放，按 F 复位。可隐藏单件，点击工程图查看所选板件的二维尺寸。用 Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做。
4. 点击保存或 Ctrl/Cmd+S 下载 .drawing 参数快照，打开可以恢复该快照。浏览器尝试以 localStorage 保存最近一份草稿，受本地文件来源和隐私设置影响。切换设备、版本或清理缓存前请保存文件。各窗口共用同一来源时最后写入的草稿会覆盖前一份。
5. 导出可选 DXF、STL 或两者。默认一次一个任务，可选双任务并行。任务使用提交那一刻的尺寸。任务中心支持下载、取消与重试，最近 12 条结果只在本次页面会话保留。关闭页面前请下载文件。

### 输出约定

所有坐标以毫米为单位，板件原点在每件下表面中心。DXF 使用直线、圆弧和圆，轮廓与开孔位于 OUTLINE 和 CUT 层。二维视图的尺寸注释不写入 DXF。二进制 STL 每个整圆用 48 段近似，导入其他软件时选毫米。电子元件、指示灯、铜柱、丝印和配色仅用于示意，不写入机械文件。本例不包含完整 PCB、电气连接、材料、公差、强度、碰撞或可制造性验证。请勿直接投产。

## 命令行与自动化

体验包中的 drawing-linux-x86_64 为 Linux 命令行程序。以下命令以源码构建后的路径为例。也可以在 Windows、macOS 或 Linux 从源码构建。用原生执行器生成相同文件时不需要启动浏览器。传入新目录，已有目录会被拒绝。成功后 stdout 输出 JSON 结果，失败时进程返回非零状态。

```sh
cargo build --release --locked
./target/release/drawing sample > design.json
./target/release/drawing export design.json parts 2
./target/release/drawing sketch examples/panel.drawing panel.dxf
```

板件 .drawing 与 design.json 采用同一份八字段 JSON。独立草图使用 drawing.sketch/1 格式，sketch 命令将文件全部图层导出为 DXF，不覆盖已有文件。样例见 examples/sensor.drawing。工作进程数可选 1 或 2，默认 1。每个文件由独立子进程生成，先写临时文件再改名。各文件独立交付，批次整体不具备原子性。网页使用临时 Worker，与原生进程的故障隔离强度不同。

### 使用命令行生成 STEP

下列命令从源码目录运行。先执行 npm ci --ignore-scripts 和 cargo build --release --locked。第一个命令用 Rust 执行任务，第二个命令使用与浏览器相同的 Replicad 和 OCCT 模块，参数依次为草图文件、新目录、厚度、外圆角半径，单位为毫米。后两个参数默认值为 3 和 0。

```sh
./target/release/drawing apply - examples/mount.json mount.drawing
node scripts/solid.mjs mount.drawing mount-output 3 0
```

结果文件为 mount-output/part.step 和 mount-output/part.stl。目录已存在时拒绝写入。标准输出给出体积、包围盒大小、无额外切除的开孔数和总开孔操作数。使用 npm run solid -- 也可以传入相同参数。

## 从源码构建

Rust 命令行和离线工作台共用 src/lib.rs，前端使用 JavaScript、OpenUI Lang、Three.js、Lucide 和 Pico CSS 的部分模块。验证环境为 Rust 1.100.1、Node.js 24 和 Linux x86_64。构建脚本生成两个 HTML、可选 CAD 内核文件及授权声明。依赖与换用兼容库的方法见 [OCCT.md](OCCT.md)。

```sh
rustup target add wasm32-unknown-unknown
npm ci --ignore-scripts
npm run build
node --test tests/solid.mjs
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --release --locked
```

浏览器回归测试使用 Python 3.12 和 Chromium。测试在本地拦截加载构建产物，不连接外部站点。

```sh
python -m pip install playwright psutil
python -m playwright install chromium
python scripts/review_test.py
python scripts/desktop_test.py
python scripts/smoke.py
python scripts/sketch_test.py
python scripts/agent_test.py
python scripts/solid_test.py
python scripts/solid_memory.py
python scripts/memory.py --agent
python scripts/agent_soak.py
python scripts/memory.py --extended
```

最后四项按 Linux PSS 统计新启动的 Chromium 进程树。详见 BENCHMARK.md。原生测试覆盖几何、边界、网格闭合及串并行输出一致性。浏览器测试比较六个板件文件、草图样例与编辑后的草图是否和原生结果逐字节一致，并检查绘制、控制点、捕捉、图层和快捷键。GitHub Actions 配置了三平台原生构建及 Linux 浏览器测试，需将代码推送到启用 Actions 的仓库后才会远程执行。

基础组件许可见 THIRD_PARTY.txt，实体模块许可随构建输出至 OCCT-NOTICES.txt。
