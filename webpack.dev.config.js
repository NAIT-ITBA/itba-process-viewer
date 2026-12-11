'use strict';

const path = require('path');

// Dev harness: the plugin module inside a plain bpmn-js Modeler in the browser, without
// Camunda Desktop Modeler. `npm run dev`, then open http://localhost:8087
module.exports = {
  mode: 'development',
  entry: './dev/app.js',
  output: { filename: 'app.js', publicPath: '/' },
  devtool: 'cheap-module-source-map',
  module: {
    rules: [ { test: /\.bpmn$/, type: 'asset/source' } ]
  },
  devServer: {
    port: 8087,
    open: false,
    static: [
      { directory: path.resolve(__dirname, 'dev'), publicPath: '/' },
      { directory: path.resolve(__dirname, 'style'), publicPath: '/style' },
      { directory: path.resolve(__dirname, 'node_modules/bpmn-js/dist/assets'), publicPath: '/bpmn-js' }
    ]
  }
};
