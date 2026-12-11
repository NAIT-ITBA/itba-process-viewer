import BpmnModeler from 'bpmn-js/lib/Modeler';

import DocOverlayModule from '../client/DocOverlay';
import sample from './sample.bpmn';

const modeler = window.modeler = new BpmnModeler({
  container: '#canvas',
  additionalModules: [ DocOverlayModule ]
});

async function open(xml) {
  try {
    await modeler.importXML(xml);
    modeler.get('canvas').zoom('fit-viewport');
  } catch (err) {
    alert('Could not open diagram: ' + err.message);
  }
}

document.getElementById('file').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (file) open(await file.text());
});
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', async e => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file) open(await file.text());
});

open(sample);
