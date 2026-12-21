# Drawing 图灵 Native 0.14.0

原生桌面测试版。主程序用 Rust、egui、Phosphor 和 OpenGL。安装包包含独立的 Node.js 24.24.0 和 Replicad / Open CASCADE WASM 工作进程，不含 Electron、Chromium 或 WebView。支持一个前台建模任务和一个后台整套出图任务，期间可查看当前结果、旋转、切换图纸、编写下一条要求或停止任务。新模型完成后一次性换入。运动和分解仅供观察，不做工程仿真。

## 安装

- Windows 10/11 x64 双击 Setup 安装到当前用户目录。安装包未签名，系统可能提示未知发布者。需要支持 OpenGL 3.1 或更新版本的显卡驱动。
- Debian 13、Ubuntu 24.04 等 x86-64 环境需 glibc 2.39 或更新版本、X11 或 XWayland、桌面 OpenGL。用 sudo apt install ./drawing-native_0.14.0_amd64.deb 安装，从应用菜单打开 Drawing Native。
- 与 0.12 独立安装。首次打开显示双导杆平口钳。可用「打开」导入 drawing.model/1 JSON 或 .drawingcad 项目。导入后生成待审核草案。升级 0.13 时请先退出程序并导出重要项目。

## 首次测试

1. 点击左侧齿轮，点「运行离线自检」。程序用内置面板生成 120 × 70 × 6 mm 实体，核对 5 个圆形开口、项目读回与 STEP、DXF、SVG、PDF 文件。测试不使用当前项目、模型服务或打印机。也可从安装目录运行 Drawing.exe --self-test，Linux 为 /opt/drawing-native/drawing-native --self-test。退出码 0 表示通过。自检不替代独立 CAD 回读或显卡测试。
2. 进入「草图」，可直接用示例，或点「新建」后在外框层拖出矩形。选择开孔层和圆工具，从圆心向外拖动。点击箭头后选中边线，可输入坐标、半径和尺寸，或拖动整个图元。右键平移、滚轮缩放，Delete 删除，Ctrl+Z 撤销，Ctrl+Shift+Z 重做。三层分别支持锁定和隐藏。拉伸包含隐藏的外框和开孔，辅助层永不参与实体生成。
3. 草图输入框接受「圆孔 20 10 6」（中心 X、Y、直径）、「开窗 10 18 12 6」、「矩形 0 0 100 60」、「直线 0 0 80 0」和「厚度 8」。通过模型服务也能提交草图命令和拉伸参数。核对预览，点「采纳草图」后再执行「拉伸建模」。
4. 外框可以是一个矩形、一个圆，或由 3 至 64 条线段首尾闭合的单个轮廓。矩形和圆形板可用矩形开窗和圆孔，可选顶面倒角、平底沉孔，矩形可加外圆角。闭合直线外框暂不支持外圆角及沉孔。同心通孔仅按最大直径切削，草图保留原始圆。每件最多 48 个特征。默认面板包含两个同心圆，预计得到 5 个圆形顶面开口。
5. 拉伸成功会进入三维草案，检查后点「采纳」。如果已有草案，请先采纳或放弃，新的成功拉伸会替换待审核草案。返回「草图」可点「读取模型草图」载入当前项目的原始轮廓。直接改写三维特征后会解除原始草图关联，建议优先修改草图并重新拉伸。
6. 「保存草图」写出 sketch.drawing、毫米制 sketch.dxf 和含参数的 source.json。可打开 .drawing、source.json 和 drawing.plan/1 任务 JSON。项目文件保留拉伸时的原始草图与参数。上次编辑的草图独立保存在日志目录的 last-sketch.json，请勿随日志发送。
7. 打开「工程图」，点「PDF / 打印」并选保存目录，生成矢量 PDF。可选择用系统阅读器打开，再按 Ctrl+P，勾选「实际大小」或 100%。默认图框采用横向 A4。自定义图框按绘图区和边界确定纸张尺寸。精密加工时请核对打印机标定和 CAD 标注。

## 试一次从装配到图纸

1. 左键拖动旋转，右键平移，滚轮缩放。双击适配。滑动「运动」观察钳口和调节轴，或用「分解」查看装配。导出使用静态装配位置。
2. 单击橙色钳口，点左侧「单件出图」。切换「工程图」检查 18 × 62 × 42 mm 和两个孔。可导入带 DRAWING_VIEW 绘图区的毫米文本 DXF 图框，示例在源码 examples/A4.dxf。
3. 「微调」可改特征、制图比例、显示项、外形目标和偏差。生成草案后，继续修改以当前草案为基础。「放弃草案」回到上次采纳的版本。发现静态干涉、干涉检查不完整或外形超差时需先处理。
4. 「采纳」会保存本机恢复副本。点「导出」选择目录，会创建独立 Drawing-xxxxxx 子目录，内含可重开的 model.drawingcad、参数 JSON、STEP、STL、DXF、SVG、PDF 和检查报告。有识别出的孔时附孔表。保存重要版本时请单独导出，恢复副本只保留最新一次采纳。
5. 本地指令用 Ctrl + Enter 或「发送」。可输入「双层支架」「支柱高度改为 46」「变径接头」「轴承座」或下列完整参数。选中实例后可试「长度改为 128 mm」等指令。修改基体会影响同零件的所有实例，切削特征不会自动跟着加深，请核对孔深与装配。

    安装板 120×80×8，孔距 96×56，孔径 6.5，圆角 5
    圆法兰 外径100 内径38 厚12 分度圆76 均布6孔 孔径8

## 整套出图

打开平口钳示例或采纳多件装配后，点右上角「整套出图」选择保存目录。导出固定使用点击时的版本。后台会逐个处理零件，前台仍可查看和修改模型。当前单件可能与前台任务同时运行，前台任务结束后才启动下一个单件。内存紧张时可通过左侧出图进度旁的 × 取消批处理。

- Drawing-xxxxxx.zip 中的 assembly.step、assembly.stl、drawing.dxf、drawing.svg、drawing.pdf 是总装文件，model.drawingcad 可重新打开，inspection.json 记录检查结果。BOM.csv 含零件编号、名称、数量和单件体积。
- parts 目录按已使用的零件编号去重。每种零件有可重开的项目、STEP、STL、DXF、SVG、PDF 和含数量的检查报告。单件按自身坐标系出图，保留总装图框和制图设置。总装外形目标只用于总装验收。
- 写出时逐件比对编号、体积和检查状态。全部成功后才会出现最终 ZIP。若某个单件因图框比例过大而失败，可在微调面板选择自动比例后重新生成和采纳。正常取消和失败会清理临时文件。
- 开发者可用 python3 scripts/verify_cad.py 文件名.zip 独立回读整套 STEP 和 DXF，检查实体数量、体积、尺寸与标注。

## Agent 和数据

默认使用本地规则。齿轮菜单可选启用兼容 Chat Completions 的模型，填写完整 HTTPS 地址、本机回环 HTTP 地址、模型名和可选密钥。配置只在本次会话内有效。点击发送时才把要求、模型或草图、选中对象、测量摘要、追问上下文和附加的原始 JPEG（含可能的元数据）交给所配置的服务。只向可信服务提交获授权资料。图片需使用支持视觉的模型，尺寸和形状需人工核实。

模型只能提交结构化方案或追问。程序复用原有特征校验、装配约束、干涉检查和工程图逻辑。请检查实际尺寸、公差和可制造性，自动检查不替代工程审核。子进程运行时限 150 秒，外部服务超时 60 秒。停止会结束本机任务，已发出的请求可能仍在服务端运行。

日志目录见设置底部。drawing.log 达到约 32 KiB 后轮换，保留一份备份。仅记时间、事件代码和耗时。approved.drawingcad 是恢复项目，可能包含设计机密，请勿随日志发送。卸载保留本地数据。

## 从源码构建

在仓库根目录执行。使用稳定 Rust、npm、Python 3.11+、fontTools 和 Debian fonts-noto-cjk。将 npm registry 上的 node-linux-x64 与 node-win-x64 的 24.24.0 包分别校验完整性并解压在 $RUNTIMES/linux 和 $RUNTIMES/win 下，保留 package/bin 路径。Windows 交叉编译需要 rustup target add x86_64-pc-windows-gnu、MinGW-w64（含 windres）、NSIS。Linux 使用 dpkg-deb。OCCT 的 JS 绑定和 wasm 独立放置，可按同接口替换。相关来源与许可见 OCCT-NOTICES.txt。

```sh
npm ci
node native/build-worker.mjs
ln -sf "$RUNTIMES/linux/package/bin/node" dist/native/node
python3 native/font.py
python3 native/sample.py
cargo build --locked --release --manifest-path native/Cargo.toml
cargo test --locked --release --manifest-path native/Cargo.toml
python3 native/check.py dist/native --verify
export CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-gcc-posix
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="$CC_x86_64_pc_windows_gnu"
cargo build --locked --release --manifest-path native/Cargo.toml --target x86_64-pc-windows-gnu
python3 native/package.py dist/packages "$RUNTIMES"
```

独立回读选项 --verify 需要 CadQuery 和 ezdxf。只构建 Linux 时跳过交叉编译，最后给打包脚本追加 linux 参数。更新 Node 时需复测 V8 参数及内存，当前短任务使用 Liftoff 基线编译，JS 堆限制不代表进程总内存上限。
