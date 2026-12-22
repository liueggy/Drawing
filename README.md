<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/drawing.png">
  <img width="100%" src="docs/images/drawing.gif" alt="Drawing 图灵 · 智能 CAD 工作台。双导杆平口钳的钳口随调节轴移动，随后分解展示五个零件。">
</picture>
</p>

<p align="center">
  <a href="https://github.com/liueggy/Drawing/actions/workflows/gpui-windows.yml"><strong>Windows x64 构建</strong></a>　·　
  <a href="docs/guide.md">快速上手</a>　·　
  <a href="examples/projects">示例工程</a>　·　
  <a href="gpui/README.md">开发指南</a>
</p>

<p align="center">用文字或参考图向 Agent 描述设计，在画布上微调尺寸，确认后整套出图。</p>

### 对话建模　「把支柱加高到 46 mm」

四根支柱同步加高，上板随之抬升 12 mm。　[原始工程](examples/projects/stand.drawingcad) · [修改后](examples/projects/tall.drawingcad)

![双层仪器支架修改前后，支柱由 34 mm 加高至 46 mm，底板尺寸保持不变](docs/images/change.png)

### 草图拉伸　从轮廓到实体

在[草图](examples/panel.drawing)上定好窗口和孔位，拉伸成 6 mm 厚的[圆角面板](examples/projects/panel.drawingcad)。

![左侧是分层草图，右侧是按同一轮廓拉伸的 120 × 70 × 6 mm 面板](docs/images/profile.png)

### 整套出图　一个装配体，五张图纸

[双导杆平口钳](examples/projects/vise.drawingcad)的两根导杆共用一张零件图。一次导出[总装图](examples/vise.pdf)、四张单件图和物料清单。

[![双导杆平口钳工程图，含俯视、正视、侧视、轴测视图和外形尺寸。点击打开 A4 矢量 PDF](docs/images/sheet.png)](examples/vise.pdf)

<p align="center">
  <strong>STEP　·　STL　·　DXF　·　SVG　·　PDF　·　BOM</strong>
</p>
