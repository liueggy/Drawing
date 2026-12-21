import { presets, generatePart } from './catalog.mjs'
import { validateMates } from './mates.mjs'
import { rules, scales } from './rules.mjs'
import { validateMotion } from './motion-plan.mjs'
const $ = (id) => document.getElementById(id)
const element = (type, text = '') => {
  const el = document.createElement(type)
  el.textContent = text
  return el
}
const types = {
  box: '方体',
  slot: '腰形槽',
  loft: '放样',
  sphere: '球体',
  extrude: '轮廓拉伸',
  revolve: '回转',
  cylinder: '圆柱',
  chamfer: '倒角',
  fillet: '圆角',
}
const labels = {
  at: '位置',
  angle: '转角 °',
  radius: '半径',
  size: '尺寸',
  height: '高度',
  width: '宽度',
  length: '长度',
  z: 'Z 平面',
  count: '数量',
  pitch: '间距',
  grid: '阵列',
  center: '中心',
}
export function configure(kind, source, selection, apply) {
  const dialog = $('cadSettings'),
    box = $('settingsFields')
  const model = structuredClone(source)
  box.replaceChildren()
  $('settingsError').textContent = ''
  $('settingsTitle').textContent = {
    new: '新建零件 · mm',
    spec: '验收与制图规范',
    tune: '微调模型 · mm',
    mates: '装配约束 · 初始位置',
    motion: '刚体运动 · 世界坐标',
  }[kind]
  $('paramSubmit').textContent = kind === 'motion' ? '预览轨迹' : '预览修改'
  const group = (target = box) => {
    const el = element('div')
    el.className = 'paramRow'
    target.append(el)
    return el
  }
  function field(parent, title, el, id) {
    const label = element('label', title)
    label.append(el)
    if (id) el.id = id
    parent.append(label)
    return el
  }
  function select(parent, title, items, value, id) {
    const el = element('select')
    for (const [v, label] of items) el.add(new Option(label, String(v)))
    el.value = String(value)
    return field(parent, title, el, id)
  }
  function num(parent, title, value, id, optional = false) {
    const el = element('input')
    el.type = 'number'
    el.step = 'any'
    el.required = !optional
    el.value = value ?? ''
    el.placeholder = '不限'
    return field(parent, title, el, id)
  }
  function vec(parent, label, values, id) {
    const row = group(parent)
    const inputs = values.map((v, i) => num(row, label + ' ' + 'XYZ'[i], v, id + i))
    return () => inputs.map((el) => el.valueAsNumber)
  }
  const instances = (model?.instances || []).map((it, i) => [
    i,
    '#' + (i + 1) + '  ' + model.parts.find((p) => p.id === it.part).name,
  ])
  let submit
  if (kind === 'new') {
    const kindField = select(
      group(),
      '零件类型',
      Object.entries(presets).map(([id, v]) => [id, v.name]),
      'plate',
      'presetKind',
    )
    const area = element('div')
    box.append(area)
    const names = {
      width: '板长',
      depth: '板宽',
      height: '厚度',
      pitchX: '孔距 X',
      pitchY: '孔距 Y',
      corner: '圆角半径',
      hole: '通孔直径',
      seat: '沉孔直径',
      sink: '沉孔深度',
      outside: '外径',
      bore: '中心孔直径',
      pcd: '分度圆直径',
      count: '均布孔数',
    }
    const render = () => {
      area.replaceChildren()
      const inputs = {}
      let row
      for (const [i, [key, value]] of Object.entries(presets[kindField.value])
        .filter(([k]) => k !== 'name')
        .entries()) {
        if (i % 3 === 0) row = group(area)
        const el = num(row, names[key], value, 'create-' + key)
        el.min = '0'
        if (key === 'count') el.step = '1'
        inputs[key] = el
      }
      area.append(
        element(
          'small',
          (kindField.value === 'plate' ? '四孔对称分布。' : '安装孔沿分度圆均布。') +
            '无需平底沉孔时，直径与深度均填 0。',
        ),
      )
      submit = () =>
        generatePart(
          kindField.value,
          Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.valueAsNumber])),
        )
    }
    kindField.onchange = render
    render()
  } else if (kind === 'spec') {
    const s = rules(model.spec)
    const row = group()
    const dims = s.target.map((v, i) => num(row, '目标 ' + 'XYZ'[i] + ' mm', v, 'target' + i, true))
    const opts = group()
    const tolerance = num(opts, '允许偏差 ± mm', s.tolerance, 'targetTol')
    tolerance.min = '0'
    const scale = select(
      opts,
      '图纸比例',
      [[0, '自动'], ...scales.map((v) => [v, v >= 1 ? v + ' : 1' : '1 : ' + Math.round(1 / v)])],
      s.scale,
      'sheetScale',
    )
    const digits = select(
      opts,
      '小数位上限',
      [0, 1, 2, 3].map((i) => [i, i + ' 位']),
      s.digits,
      'sheetDigits',
    )
    const switches = group()
    const hidden = select(
      switches,
      '隐藏线',
      [
        [1, '显示'],
        [0, '隐藏'],
      ],
      +s.hidden,
      'sheetHidden',
    )
    const iso = select(
      switches,
      '轴测图',
      [
        [1, '显示'],
        [0, '隐藏'],
      ],
      +s.iso,
      'sheetIso',
    )
    const pitch = select(
      switches,
      '孔距标注',
      [
        [1, '自动'],
        [0, '关闭'],
      ],
      +s.pitch,
      'sheetPitch',
    )
    box.append(element('small', '目标是整个模型的外形尺寸。留空的方向不做验收。'))
    submit = () => {
      model.spec = rules({
        target: dims.map((el) => (el.value === '' ? null : el.valueAsNumber)),
        tolerance: tolerance.valueAsNumber,
        scale: +scale.value,
        digits: +digits.value,
        hidden: !!+hidden.value,
        iso: !!+iso.value,
        pitch: !!+pitch.value,
      })
    }
  } else if (kind === 'mates') {
    const mates = model.mates || []
    const label = (i) => '#' + (i + 1) + ' ' + model.parts.find((p) => p.id === model.instances[i].part).name
    const sides = [
      ['min', '最小端'],
      ['center', '中心'],
      ['max', '最大端'],
      ['origin', '原点'],
    ]
    const sideName = Object.fromEntries(sides)
    const choice = select(
      group(),
      '关系',
      [
        [-1, '＋ 新建约束'],
        ...mates.map((m, i) => [
          i,
          label(m.base) +
            ' ' +
            sideName[m.from] +
            ' → ' +
            label(m.target) +
            ' ' +
            sideName[m.to] +
            ' · ' +
            m.axis +
            ' ' +
            m.gap +
            ' mm',
        ]),
      ],
      mates.findIndex((m) => m.target === selection),
      'mateChoice',
    )
    const area = element('div')
    box.append(area)
    const render = () => {
      area.replaceChildren()
      const idx = +choice.value
      const m = mates[idx] || {
        base: selection === 0 ? 1 : 0,
        target: selection ?? 1,
        axis: 'Z',
        from: 'max',
        to: 'min',
        gap: 0,
      }
      let row = group(area)
      const base = select(row, '基准件', instances, m.base, 'mateBase')
      const from = select(row, '基准位置', sides, m.from, 'mateFrom')
      row = group(area)
      const target = select(row, '跟随件', instances, m.target, 'mateTarget')
      const to = select(row, '跟随位置', sides, m.to, 'mateTo')
      row = group(area)
      const axis = select(
        row,
        '世界方向',
        [...'XYZ'].map((a) => [a, a]),
        m.axis,
        'mateAxis',
      )
      const gap = num(row, '偏移 mm', m.gap, 'mateGap')
      const hint = element('small')
      const explain = () => {
        hint.textContent =
          label(+target.value) +
          ' 的 ' +
          axis.value +
          ' 向' +
          sideName[to.value] +
          '对齐 ' +
          label(+base.value) +
          ' 的' +
          sideName[from.value] +
          '，偏移 ' +
          gap.value +
          ' mm。端点和中心按外包尺寸计算，不改变运动轨迹。'
      }
      for (const el of [target, base, to, from, axis, gap]) el.oninput = explain
      explain()
      area.append(hint)
      const remove =
        idx >= 0
          ? select(
              group(area),
              '操作',
              [
                [0, '更新约束'],
                [1, '删除约束并保留当前位置'],
              ],
              0,
              'mateRemove',
            )
          : null
      submit = () => {
        const next = mates.slice()
        const item = {
          base: +base.value,
          target: +target.value,
          axis: axis.value,
          from: from.value,
          to: to.value,
          gap: gap.valueAsNumber,
        }
        if (remove?.value === '1') next.splice(idx, 1)
        else if (idx >= 0) next[idx] = item
        else next.push(item)
        model.mates = validateMates(next, instances.length)
      }
    }
    choice.onchange = render
    render()
  } else if (kind === 'motion') {
    const row = group()
    const moving = select(
      row,
      '运动实例',
      instances,
      selection ?? model.motion?.tracks[0]?.index ?? 0,
      'trackIndex',
    )
    const sample = num(row, '采样数', model.motion?.samples ?? 13, 'trackSamples')
    sample.min = 2
    sample.max = 61
    sample.step = 1
    const params = element('div')
    box.append(params)
    const render = () => {
      params.replaceChildren()
      const index = +moving.value
      const track = model.motion?.tracks.find((t) => t.index === index)
      const line = group(params)
      const axis = select(
        line,
        '旋转轴',
        ['X', 'Y', 'Z'].map((a) => [a, a]),
        track?.axis ?? 'Z',
        'trackAxis',
      )
      const angle = num(line, '总转角 °', track?.angle ?? 360, 'trackAngle')
      const pivot = vec(params, '支点', track?.pivot ?? model.instances[index].at ?? [0, 0, 0], 'pivot')
      const travel = vec(params, '行程', track?.travel ?? [0, 0, 0], 'travel')
      const keep = select(
        group(params),
        '其他轨迹',
        [
          [1, '同步播放'],
          [0, '仅移动本件'],
        ],
        1,
        'keepTracks',
      )
      params.append(element('small', '先绕支点旋转，再沿行程平移。输入零转角与零行程可移除该轨迹。'))
      submit = () => {
        const tracks = keep.value === '1' ? (model.motion?.tracks.filter((t) => t.index !== index) ?? []) : []
        if (angle.valueAsNumber || travel().some((v) => v !== 0))
          tracks.push({
            index,
            axis: axis.value,
            angle: angle.valueAsNumber,
            pivot: pivot(),
            travel: travel(),
          })
        if (!tracks.length) delete model.motion
        else model.motion = validateMotion({ tracks, samples: sample.valueAsNumber }, model.instances.length)
      }
    }
    moving.onchange = render
    render()
  } else {
    const index = select(group(), '实例', instances, selection ?? 0, 'tuneIndex')
    const area = element('div')
    box.append(area)
    const render = () => {
      area.replaceChildren()
      const instance = model.instances[+index.value]
      const part = model.parts.find((p) => p.id === instance.part)
      const items = part.features.map((f, i) => [
        i,
        i +
          1 +
          ' · ' +
          ({ add: '合并', cut: '切除', intersect: '相交' }[f.op] || '') +
          (types[f.shape || f.op] || f.op),
      ])
      items.push([-1, '装配位置 · 仅当前实例'])
      const feature = select(group(area), '特征', items, 0, 'tuneFeature')
      const params = element('div')
      area.append(params)
      const fields = () => {
        params.replaceChildren()
        const f = part.features[+feature.value],
          changes = []
        if (!f) {
          const at = vec(params, '位置', instance.at ?? [0, 0, 0], 'instanceAt')
          const driven = model.mates?.filter((m) => m.target === +index.value) ?? []
          for (const m of driven) $('instanceAt' + 'XYZ'.indexOf(m.axis)).disabled = true
          if (driven.length) params.append(element('small', '锁定的坐标由装配约束决定，请在「约束」中调整。'))
          const row = group(params)
          const axis = select(
            row,
            '旋转轴',
            ['X', 'Y', 'Z'].map((a) => [a, a]),
            instance.axis || 'Z',
            'instanceAxis',
          )
          const angle = num(row, '角度 °', instance.angle ?? 0, 'instanceAngle')
          submit = () => Object.assign(instance, { at: at(), axis: axis.value, angle: angle.valueAsNumber })
          return
        }
        const write = (obj, key, row, name, id) => {
          const el = num(row, name, obj[key], id)
          changes.push(() => {
            obj[key] = el.valueAsNumber
          })
        }
        function visit(o, prefix = '') {
          for (const [key, val] of Object.entries(o)) {
            const name = prefix + (labels[key] || key)
            if (typeof val === 'number') write(o, key, group(params), name, 'feature-' + key)
            else if (Array.isArray(val)) {
              if (val.every(Number.isFinite)) {
                const row = group(params)
                val.forEach((v, i) => write(val, i, row, name + ' ' + 'XYZ'[i], 'feature-' + key + i))
              } else val.forEach((v, i) => visit(v, (key === 'sections' ? '截面' : '顶点') + (i + 1) + ' · '))
            } else if (val && typeof val === 'object') visit(val)
          }
        }
        visit(f)
        const count = model.instances.filter((i) => i.part === part.id).length
        if (count > 1)
          params.append(element('small', '该定义由 ' + count + ' 个实例共用，修改会同步到所有实例。'))
        submit = () => changes.forEach((change) => change())
      }
      feature.onchange = fields
      fields()
    }
    index.onchange = render
    render()
  }
  $('settingsClose').onclick = $('settingsCancel').onclick = () => dialog.close()
  $('paramForm').onsubmit = (e) => {
    e.preventDefault()
    try {
      const generated = submit()
      dialog.close()
      apply(kind === 'new' ? generated : model)
    } catch (err) {
      $('settingsError').textContent = err.message
    }
  }
  dialog.showModal()
}

export function differences(base, next) {
  if (!base) return ''
  const changes = []
  if (JSON.stringify(base.spec) !== JSON.stringify(next.spec)) changes.push('验收与制图规范')
  const before = base.mates ?? [],
    after = next.mates ?? []
  if (before.length !== after.length) changes.push('装配约束 ' + before.length + ' → ' + after.length + ' 条')
  else
    after.forEach((m, i) => {
      const p = before[i]
      const describe = (a) =>
        '#' + (a.base + 1) + ' ' + a.from + ' → #' + (a.target + 1) + ' ' + a.to + ' ' + a.axis
      if (describe(p) !== describe(m))
        changes.push('约束 ' + (i + 1) + ' 改为 ' + describe(m) + ' ' + m.gap + ' mm')
      else if (p.gap !== m.gap) changes.push('约束 ' + (i + 1) + ' 偏移 ' + p.gap + ' → ' + m.gap + ' mm')
    })
  if (JSON.stringify(base.motion) !== JSON.stringify(next.motion)) changes.push('运动轨迹')
  if (JSON.stringify(base.instances) !== JSON.stringify(next.instances)) changes.push('装配位置或实例')
  for (const p of next.parts) {
    const prior = base.parts.find((x) => x.id === p.id)
    if (!prior) {
      changes.push('新增 ' + p.name)
      continue
    }
    if (prior.features.length !== p.features.length)
      changes.push(p.name + ' 特征数 ' + prior.features.length + ' → ' + p.features.length)
    p.features.forEach((f, i) => {
      const a = prior.features[i]
      if (!a || JSON.stringify(a) === JSON.stringify(f)) return
      const keys = Object.keys(f).filter((key) => JSON.stringify(a[key]) !== JSON.stringify(f[key]))
      const key = keys[0]
      const scalar = keys.length === 1 && Number.isFinite(a[key]) && Number.isFinite(f[key])
      changes.push(
        p.name +
          ' #' +
          (i + 1) +
          ' ' +
          (scalar ? (labels[key] || key) + ' ' + a[key] + ' → ' + f[key] : '特征变更'),
      )
    })
  }
  for (const p of base.parts) if (!next.parts.some((x) => x.id === p.id)) changes.push('移除 ' + p.name)
  return changes.slice(0, 4).join(' · ') + (changes.length > 4 ? ' 等 ' + changes.length + ' 项' : '')
}
