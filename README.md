# Drawing 图灵 · 0.3.0

一个使用 Rust 几何内核的离线二维草图与参数化板件工作台。内置带开孔的面板草图，以及由上盖、主控板和底板组成的环境传感器装配示例。当前不包含约束求解、草图拉伸、电路设计、商业 CAD 联动或聊天助手。

## 直接使用

解压后用现代浏览器打开 Drawing.html。设备内存较小时可用 Drawing-2D.html，轻量版去掉了三维渲染器，保留相同的 Rust 内核、参数和文件导出。运行时不需要安装开发工具或访问网络。浏览器需支持 WebAssembly 和 Web Workers。三维视图需要 WebGL 2，不可用时显示二维图。

如果浏览器禁用了本地 HTML 文件，可在支持本地服务的环境下将所需的 HTML 单独放入空目录，从该目录运行 `python -m http.server 8000 --bind 127.0.0.1`，再访问 `http://127.0.0.1:8000/Drawing-2D.html` 或 `http://127.0.0.1:8000/Drawing.html`。

### Agent 实时绘图

点击顶部的 Agent 机器人图标，选择「预览」或「单步」查看显示屏安装板的绘制过程。点击「应用」才会替换当前草图，Ctrl/Cmd+Z 整批撤销。也可导入 JSON 任务或从外部 Agent 逐条接收命令。接入方式、任务格式与保护范围见 [AGENT.md](AGENT.md)。

### 二维草图

点击「二维草图」进入独立文档。默认载入带开孔的面板样例，点击「新建」清空，点击「恢复示例」重新载入。两项操作都能撤销。样例文件在 examples/panel.drawing 中。

- 选择直线、矩形或圆，拖动或依次指定两点。直线绘制时按住 Shift 限制水平或垂直方向。画圆先定圆心，再定半径。按 Esc 回到选择。
- 单击轮廓或图元列表选中对象，拖动轮廓或中心点平移。拖动角点、端点或圆周点调整几何。右侧属性可输入精确数值，坐标原点按图中两条轴线交点确定，Y 轴向上。键盘方向键微调，Shift 配合方向键移动十倍距离。
- 在左侧选定新图元的绘制图层。三个固定层对应 OUTLINE、CUT、GUIDE，均可隐藏或锁定。改变已有图元的图层用右侧「所属图层」。辅助线是普通直线，不自动构成约束。
- 捕捉支持 0.5、1、2、5、10 mm 网格，以及端点、中心和中点。按住 Alt 临时跳过。画布缩得较小时会简化网格显示。滚轮缩放，右键或平移工具拖动视图。
- 快捷键包括 V 选择、L 直线、R 矩形、C 圆、H 平移、S 捕捉、F 适应窗口、Ctrl/Cmd+D 复制、Delete 删除、Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做。
- 「保存」下载当前完整草图，包括隐藏图元。图层锁定、可见性、视图和捕捉设置仅在当次会话有效。「导出」直接下载可见图层的 DXF，矩形为闭合多段线，圆为原生圆。若不需要辅助线，请先隐藏该层。
- 支持最多 1000 个图元，保留最近 60 次草图修改。草图和装配的历史、自动保存及 .drawing 文件独立，打开文件会切换到对应文档。建议关闭页面前手动保存。

### 参数化板件与工程图

1. 在工程树中选择板件。手机上点选左侧面板图标打开工程树，右侧滑杆图标打开属性。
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

## 从源码构建

原生和离线工作台共用 src/lib.rs，前端使用 JavaScript、Three.js、Lucide 和 Pico CSS 的部分模块。验证环境为 Rust 1.100.1、Node.js 24 和 Linux x86_64。工作台的构建脚本把 Wasm、前端资源与第三方声明打包到两个独立 HTML 中。

```sh
rustup target add wasm32-unknown-unknown
npm ci --ignore-scripts
npm run build
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --release --locked
```

浏览器回归测试使用 Python 3.12 和 Chromium。测试在本地拦截加载构建产物，不连接外部站点。

```sh
python -m pip install playwright psutil
python -m playwright install chromium
python scripts/smoke.py
python scripts/sketch_test.py
python scripts/agent_test.py
python scripts/memory.py --agent
python scripts/agent_soak.py
python scripts/memory.py --extended
```

最后三项按 Linux PSS 统计新启动的 Chromium 进程树。详见 BENCHMARK.md。原生测试覆盖几何、边界、网格闭合及串并行输出一致性。浏览器测试比较六个板件文件、草图样例与编辑后的草图是否和原生结果逐字节一致，并检查绘制、控制点、捕捉、图层和快捷键。GitHub Actions 配置了三平台原生构建及 Linux 浏览器测试，需将代码推送到启用 Actions 的仓库后才会远程执行。

第三方依赖许可见 THIRD_PARTY.txt。
