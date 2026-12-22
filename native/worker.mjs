import { sketchModel } from './sketch.mjs'
import { writeFileSync } from 'node:fs'
import { buildModel, projections } from '../ui/model-core.mjs'
import { cadSheet } from '../ui/cad-sheet.mjs'
import { presets, generatePart, parsePart } from '../ui/catalog.mjs'
import { applyAction, protectRules } from '../ui/cad-actions.mjs'
import { holeCSV } from '../ui/holes.mjs'
import { tools } from '../ui/model-tools.mjs'
import agent from '../desktop/agent.cjs'
import stand from '../examples/stand.json'
import vise from '../examples/vise.json'
import nozzle from '../examples/nozzle.json'
import bearing from '../examples/bearing.json'

function local(text, model, selection) {
  if (/^(?:生成)?(安装板|圆法兰)$/.test(text)) {
    const kind = text.endsWith('安装板') ? 'plate' : 'flange'
    return generatePart(kind, presets[kind])
  }
  if (/单件|单独/.test(text) && selection != null)
    return applyAction(model, { type: 'part', index: selection })
  const height = text.match(/支柱(?:高度|高)?(?:改为|设为|改成)?\s*(\d+(?:\.\d+)?)/)
  if (height && (model?.title === stand.title || /支架/.test(text))) {
    if (+height[1] > 100) throw Error('支柱高度不能超过 100 mm。')
    return applyAction(model?.title === stand.title ? model : stand, {
      type: 'edit',
      part: 'Post',
      feature: 0,
      values: { height: +height[1] },
    })
  }
  if (/^(生成|创建|绘制)?(双层仪器支架|双层支架|支架)$/.test(text)) return stand
  if (/^(生成|创建|绘制)?(双导杆平口钳|平口钳|台钳)$/.test(text)) return vise
  if (/^(生成|创建|绘制)?(偏心)?变径接头$/.test(text)) return nozzle
  if (/^(生成|创建|绘制)?(法兰)?轴承座$/.test(text)) return bearing
  const edit = text.match(
    /^(?:将|把)?(?:选中(?:的)?(?:零件)?)?(?:的)?(高度|厚度|宽度|长度|半径)(?:改为|设为|改成|调整为)?\s*([\d.]+)\s*(?:mm|毫米)?$/i,
  )
  if (edit && model) {
    const index = selection ?? (model.instances.length === 1 ? 0 : null)
    if (index === null) throw Error('请先在画布选中零件。')
    const id = model.instances[index].part
    const base = model.parts.find((p) => p.id === id).features[0]
    const field = { 高度: 'height', 厚度: 'height', 宽度: 'width', 长度: 'length', 半径: 'radius' }[edit[1]]
    const value = Number(edit[2])
    const values = {}
    if (field in base) values[field] = value
    else if (base.shape === 'box' && field !== 'radius') {
      const size = [...base.size]
      size[{ length: 0, width: 1, height: 2 }[field]] = value
      values.size = size
    } else throw Error('基体没有这个参数，请打开微调选择对应特征。')
    return applyAction(model, { type: 'edit', part: id, feature: 0, values })
  }
  const result = parsePart(text)
  if (!result) throw Error('本地模式支持示例、安装板和圆法兰尺寸指令。自由描述请在设置中连接模型。')
  return result
}

async function run() {
  let input = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) input += chunk
  const request = JSON.parse(input)
  input = ''
  // Discovery is a read-only request to the explicitly supplied provider: no CAD, photo or
  // project context is included, and provider bodies/errors never expose a key in the UI.
  if (request.discover) {
    let result
    try { result = await agent.models(request.discover, AbortSignal.timeout(15000)) }
    catch (error) { throw Error(agent.explain(error)) }
    writeFileSync('card.json', JSON.stringify(result))
    return
  }
  const { project, text, selection, config, image, referenceInstruction, answerTo, measured, batchPart, extrusion, sketchChat } = request
  let { model, template = null } = project
  let source = project.source
  if (extrusion) {
    model = sketchModel(extrusion, project.model?.spec)
    source = extrusion
  }
  let reply = ''
  if (extrusion) {
    const holes = extrusion.sketch.entities.filter((e) => e.kind === 'circle' && e.layer === 1)
    const count = holes.length - new Set(holes.map((e) => e.x + ',' + e.y)).size
    if (count) reply = '已合并 ' + count + ' 个同心通孔，实体取较大孔径，原始草图保留全部圆。'
  }
  const report = (tool) => writeFileSync('stage', tool)
  if (text) {
    let next
    if (config) {
      report('agent')
      let response
      try {
        response = await agent.complete(
          agent.settings(config),
          sketchChat
            ? {
                document: 'sketch',
                text,
                selection,
                answerTo,
                entities: sketchChat.entities,
                blocked: sketchChat.blocked,
                extrude: sketchChat.params,
              }
            : { document: 'model', text, model, selection, tools, image, referenceInstruction, answerTo, ...measured },
          AbortSignal.timeout(60000),
        )
      } catch (error) {
        throw Error(agent.explain(error))
      }
      reply = String(response.reply || '').slice(0, 600)
      if (response.ui) {
        const match = /^\s*root\s*=\s*(Ask|Facts)\((.*)\)\s*$/s.exec(response.ui)
        if (!match) throw Error('无法识别 Agent 卡片')
        const [title, items] = JSON.parse('[' + match[2] + ']')
        if (
          !Array.isArray(items) ||
          items.length > 6 ||
          ![title, ...items].every((v) => typeof v === 'string' && v.length <= 140)
        )
          throw Error('卡片格式错误')
        writeFileSync('card.json', JSON.stringify({ title, items, ask: match[1] === 'Ask' }))
        return
      }
      if (sketchChat) {
        writeFileSync('card.json', JSON.stringify({ sketchProposal: response }))
        return
      }
      next = response.action ? applyAction(model, response.action) : response.model
    } else {
      next = local(text, model, selection)
      if (/高度|厚度|宽度|长度|半径/.test(text))
        reply = '已调整基体及其所有同名实例。请复核孔深、孔距和装配间隙。'
    }
    model = protectRules(next, model)
    source = undefined
  }
  if (JSON.stringify(model).length > 131072) throw Error('模型超过大小限制')
  report('kernel')
  const init = require('./replicad_single.cjs')
  const oc = await init({ print: () => {} })
  const { solid, placed, step, stl, size, bounds, checks, assessment, holes, bom, relations } = buildModel(
    oc,
    model,
    report,
  )
  if (placed) model.instances = placed
  const preview = []
  const paths = projections(solid, report)
  report('dxf')
  const { sheet, dxf, dimensions, note, scale, viewBox } = cadSheet(
    paths,
    bounds,
    model.title,
    model.instances.length,
    template,
    model.spec,
    holes,
    model,
    preview,
  )
  const save = async (name, blob) => writeFileSync(name, new Uint8Array(await blob.arrayBuffer()))
  if (!batchPart) for (const [i, p] of bom.entries()) await save('part' + i + '.stl', p.mesh)
  for (const [key, blob] of Object.entries({ step, stl, dxf, svg: sheet })) await save('model.' + key, blob)
  if (holes.length) writeFileSync('model.holes.csv', holeCSV(holes))
  const summary = {
    size,
    bounds,
    scale,
    checks,
    assessment,
    dimensions,
    note,
    holes,
    relations,
    bom: bom.map(({ mesh, ...p }) => p),
  }
  writeFileSync('model.report.json', JSON.stringify(summary, null, 2))
  writeFileSync('model.json', JSON.stringify(model, null, 2))
  writeFileSync('model.drawingcad', JSON.stringify({ format: 'drawing.project/1', model, template, source }))
  writeFileSync('view.json', JSON.stringify({ preview, viewBox, reply }))
}
run().catch((e) => {
  writeFileSync('error', String(e.message || '建模失败').slice(0, 240))
  process.exitCode = 1
})
