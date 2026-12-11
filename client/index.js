import { registerBpmnJSPlugin } from 'camunda-modeler-plugin-helpers';

import DocOverlayModule from './DocOverlay';

// Adds the documentation overlay to every BPMN editor (Camunda 7 and Camunda 8 diagrams)
registerBpmnJSPlugin(DocOverlayModule);
