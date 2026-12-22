<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/linear-stage.png">
  <img width="100%" src="docs/images/linear-stage.gif" alt="Drawing 图灵 · 智能 CAD 工作台。精密丝杆定位滑台回转观察、70 mm 往复位移、20 个实例分解与复位。">
</picture>
</p>

<p align="center">
  <a href="https://github.com/liueggy/Drawing/actions/workflows/gpui-windows.yml"><strong>Windows x64 构建</strong></a>　·　
  <a href="docs/guide.md">快速上手</a>　·　
  <a href="examples/projects">示例工程</a>　·　
  <a href="gpui/README.md">开发指南</a>
</p>

<p align="center">用文字或参考图向 Agent 描述设计，在画布上微调尺寸，确认后整套出图。</p>

### 交互装配　精密丝杆定位滑台

11 种零件、20 个实例，包含底板、导轨端座、直线轴套、丝杆螺母、载物板和紧固件。拖动运动进度观察 70 mm 往复行程，分解装配、旋转观察并复位。

[可编辑工程](examples/projects/linear-stage.drawingcad) · [离线交互预览（下载 HTML 后在浏览器打开）](docs/demo/linear-stage.html) · [整套出图包](examples/linear-stage.zip)

### 对话建模　「把支柱加高到 46 mm」

四根支柱同步加高，上板随之抬升 12 mm。　[原始工程](examples/projects/stand.drawingcad) · [修改后](examples/projects/tall.drawingcad)

![双层仪器支架修改前后，支柱由 34 mm 加高至 46 mm，底板尺寸保持不变](docs/images/change.png)

### 草图拉伸　从轮廓到实体

在[草图](examples/panel.drawing)上定好窗口和孔位，拉伸成 6 mm 厚的[圆角面板](examples/projects/panel.drawingcad)。

![左侧是分层草图，右侧是按同一轮廓拉伸的 120 × 70 × 6 mm 面板](docs/images/profile.png)

### 整套出图　一个装配体，十二张图纸

以滑台装配为例，重复使用的螺钉、导杆和轴套各自共用一张零件图。一次导出[总装图](examples/linear-stage.pdf)、11 张单件图、BOM 及配套 CAD 文件。

[![精密丝杆定位滑台总装工程图，含俯视、正视、侧视、轴测视图与总体尺寸。点击打开 A4 矢量 PDF](docs/images/linear-stage-sheet.png)](examples/linear-stage.pdf)

<p align="center">
  <strong>STEP　·　STL　·　DXF　·　SVG　·　PDF　·　BOM</strong>
</p>
