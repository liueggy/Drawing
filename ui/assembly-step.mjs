// Adapted from Replicad 1.2.2, src/export/assemblyExporter.ts
// Copyright 2023 QuaroTech Sàrl, MIT (see OCCT-NOTICES.txt).
// Use a root assembly and component links so repeated parts share one definition.
export function assemblySTEP(oc, parts, instances) {
  const str = (s) => new oc.TCollection_ExtendedString(s, true)
  const doc = new oc.TDocStd_Document(str('XmlOcaf'))
  oc.XCAFDoc_ShapeTool.SetAutoNaming(false)
  const main = doc.Main(),
    tool = oc.XCAFDoc_DocumentTool.ShapeTool(main)
  const colors = oc.XCAFDoc_DocumentTool.ColorTool(main)
  const name = (node, id) => oc.TDataStd_Name.Set(node, str(id))
  const root = tool.NewShape()
  name(root, 'Drawing')
  const nodes = new Map()
  for (const [id, { shape, color }] of parts) {
    const label = tool.NewShape()
    tool.SetShape(label, shape.wrapped)
    name(label, id)
    const rgb = color
      .slice(1)
      .match(/../g)
      .map((x) => parseInt(x, 16) / 255)
    colors.SetColor(label, new oc.Quantity_ColorRGBA(...rgb, 1), oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf)
    nodes.set(id, label)
  }
  for (const [i, { part, angle = 0, axis = 'Z', at = [0, 0, 0] }] of instances.entries()) {
    const t = new oc.gp_Trsf()
    if (angle) {
      const direction = new oc.gp_Dir(...['X', 'Y', 'Z'].map((x) => Number(x === axis)))
      t.SetRotation(new oc.gp_Ax1(new oc.gp_Pnt(0, 0, 0), direction), (angle * Math.PI) / 180)
    }
    t.SetTranslationPart(new oc.gp_Vec(...at))
    const link = tool.AddComponent(root, nodes.get(part), new oc.TopLoc_Location(t))
    name(link, part + '-' + (i + 1))
  }
  tool.UpdateAssemblies()
  const writer = new oc.STEPCAFControl_Writer(new oc.XSControl_WorkSession(), false)
  writer.SetColorMode(true)
  writer.SetNameMode(true)
  oc.Interface_Static.SetIVal('write.step.assembly', 2)
  oc.Interface_Static.SetIVal('write.step.schema', 5)
  const path = 'assembly.step'
  if (!writer.Perform(doc, path, new oc.Message_ProgressRange())) throw Error('STEP 装配导出失败')
  const bytes = oc.FS.readFile('/' + path)
  oc.FS.unlink('/' + path)
  return new Blob([bytes], { type: 'application/step' })
}
