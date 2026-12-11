// Highlight categories. Each one yields the set of business objects to highlight;
// everything else on the canvas fades.

const isA = (bo, ...types) => !!bo && types.some(t => bo.$instanceOf(t));

export function buildHighlights(elementRegistry) {
  const allEls = elementRegistry.filter(el => el.parent && el.type !== 'label' && el.businessObject);
  const bos = () => allEls.map(e => e.businessObject);

  // Innermost lane of every flow node (a parent lane also lists its child lanes' nodes)
  const laneDepth = el => {
    let d = 0, p = el.parent;
    while (p) { if (isA(p.businessObject, 'bpmn:Lane')) d++; p = p.parent; }
    return d;
  };
  const laneOf = new Map();
  elementRegistry.filter(el => isA(el.businessObject, 'bpmn:Lane'))
    .sort((a, b) => laneDepth(a) - laneDepth(b))
    .forEach(lane => (lane.businessObject.flowNodeRef || []).forEach(n => laneOf.set(n, lane.businessObject)));

  // Rework loops: strongly connected components of the sequence-flow graph (Tarjan)
  function sequenceCycles() {
    const flows = bos().filter(bo => isA(bo, 'bpmn:SequenceFlow'));
    const out = new Map();
    flows.forEach(f => {
      if (!out.has(f.sourceRef)) out.set(f.sourceRef, []);
      out.get(f.sourceRef).push(f.targetRef);
    });
    const index = new Map(), low = new Map(), onStack = new Set(), stack = [], comp = new Map();
    let i = 0, c = 0;
    const visit = v => {
      index.set(v, i); low.set(v, i); i++; stack.push(v); onStack.add(v);
      for (const w of out.get(v) || []) {
        if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
        else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
      }
      if (low.get(v) === index.get(v)) {
        let w; const members = [];
        do { w = stack.pop(); onStack.delete(w); members.push(w); } while (w !== v);
        members.forEach(m => comp.set(m, { id: c, size: members.length }));
        c++;
      }
    };
    [...out.keys()].forEach(v => { if (!index.has(v)) visit(v); });
    const set = new Set();
    flows.forEach(f => {
      const a = comp.get(f.sourceRef), b = comp.get(f.targetRef);
      const inCycle = a && b && a.id === b.id && (a.size > 1 || f.sourceRef === f.targetRef);
      if (inCycle) { set.add(f); set.add(f.sourceRef); set.add(f.targetRef); }
    });
    return set;
  }

  function handOffs() {
    const set = new Set();
    bos().forEach(bo => {
      const crossesLane = isA(bo, 'bpmn:SequenceFlow') && laneOf.has(bo.sourceRef) && laneOf.has(bo.targetRef)
        && laneOf.get(bo.sourceRef) !== laneOf.get(bo.targetRef);
      if (crossesLane || isA(bo, 'bpmn:MessageFlow')) { set.add(bo); set.add(bo.sourceRef); set.add(bo.targetRef); }
    });
    return set;
  }

  const byType = (...types) => () => new Set(bos().filter(bo => isA(bo, ...types)));

  // A category plus the connections of the given types and the elements at both ends of them
  const withConnected = (nodeTypes, connectionTypes) => () => {
    const set = byType(...nodeTypes, ...connectionTypes)();
    allEls.filter(e => e.waypoints && isA(e.businessObject, ...connectionTypes)).forEach(c => {
      if (c.source) set.add(c.source.businessObject);
      if (c.target) set.add(c.target.businessObject);
    });
    return set;
  };

  const highlights = [
    { key: 'activities', label: 'Activities', set: byType('bpmn:Task', 'bpmn:CallActivity') },
    { key: 'subprocesses', label: 'Subprocesses', set: byType('bpmn:SubProcess') },
    { key: 'loops', label: 'Loops', set: () => {
      const s = sequenceCycles();
      allEls.forEach(e => { if (e.businessObject.loopCharacteristics) s.add(e.businessObject); });
      return s;
    } },
    { key: 'handoffs', label: 'Hand-offs', set: handOffs },
    { key: 'events', label: 'Events', set: byType('bpmn:Event') },
    // Pools, lanes and message flows, plus the elements that send or receive the messages
    { key: 'collaboration', label: 'Collaboration',
      set: withConnected([ 'bpmn:Participant', 'bpmn:Lane' ], [ 'bpmn:MessageFlow' ]) },
    // Data objects and stores, their data associations, and the activities that read or write them
    { key: 'data', label: 'Data objects',
      set: withConnected([ 'bpmn:DataObjectReference', 'bpmn:DataStoreReference' ],
        [ 'bpmn:DataInputAssociation', 'bpmn:DataOutputAssociation' ]) }
  ];

  highlights.forEach(h => {
    h.bos = h.set();
    // Count distinct diagram elements (a collapsed subprocess appears on two planes: count it once)
    h.count = new Set(allEls.filter(e => h.bos.has(e.businessObject)).map(e => e.businessObject)).size;
  });

  return highlights;
}
