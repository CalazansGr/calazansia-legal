// node render/3d/build.js  -> render/3d/three3d.js
const path = require('path');
require('esbuild').buildSync({ entryPoints: [path.join(__dirname, 'entrada.js')], bundle: true, format: 'iife',
  minify: true, outfile: path.join(__dirname, 'three3d.js') });
console.log('ok: render/3d/three3d.js');
