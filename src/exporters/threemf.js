import { buildSolidMesh } from '../geometry/mesh.js';
import { buildBasePlateLayer } from '../geometry/base-plate.js';
import { makeZip } from './zip.js';

// Materials & Properties extension (m:colorgroup / pid+pindex) so
// slicers that support 3MF materials show every layer pre-colored.
//
// Critically, every layer's loops live in the same pixel-space
// coordinate system (same w/h from vectorize()) and every layer is
// scaled by the same printWidthMM/thicknessMM, so placing all the
// resulting objects at an identity transform in one file keeps them
// in exact registration automatically -- unlike importing separate
// STL files one at a time, where a slicer's auto-center/auto-arrange
// behavior breaks alignment and causes z-fighting/gaps between colors.
// ---------------------------------------------------------------
// ---------------------------------------------------------------
// Bambu Studio / OrcaSlicer-derived slicers (which Anycubic's slicer
// is one of) don't drive per-part filament color from the standard
// 3MF <basematerials>/pid+pindex mechanism above -- that's kept for
// spec-compliant readers, but these slicers primarily read their own
// proprietary metadata files inside the package:
//   - Metadata/project_settings.config: the project's filament
//     palette (a flat JSON array of hex colors, one per filament slot)
//   - Metadata/model_settings.config: which object/part uses which
//     filament slot (1-indexed "extruder" number)
// Neither is part of the official 3MF spec or documented by Bambu, so
// this is built from the observed structure of real project files
// rather than a spec. If a slicer ignores or misparses it, the field
// names below (especially the "extruder"/"filament_colour" keys) are
// the first place to adjust.
// ---------------------------------------------------------------
function escapeXml(str){
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildProjectSettingsConfig(layers, opts = {}){
  const material = opts.filamentType || 'PLA';
  const obj = {
    filament_colour: layers.map(l => l.hex.toUpperCase()),
    filament_type: layers.map(() => material),
    filament_settings_id: layers.map((l, i) => l.name || ('Color ' + (i+1)))
  };
  return JSON.stringify(obj, null, 4);
}

function buildModelSettingsConfig(parentObjId, partObjIds, layers){
  const identity4x4 = '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1';
  const partTags = partObjIds.map((partId, i) => {
    const label = escapeXml(layers[i].name || ('Color ' + (i+1) + ' ' + layers[i].hex.toUpperCase()));
    return '<part id="' + partId + '" subtype="normal_part">' +
      '<metadata key="name" value="' + label + '"/>' +
      '<metadata key="matrix" value="' + identity4x4 + '"/>' +
      '<metadata key="source_file" value=""/>' +
      '<metadata key="extruder" value="' + (i+1) + '"/>' +
      '</part>';
  }).join('');

  return '<?xml version="1.0" encoding="UTF-8"?>' +
    '<config>' +
    '<object id="' + parentObjId + '">' +
    '<metadata key="name" value="Vectorized Multicolor Object"/>' +
    '<metadata key="extruder" value="1"/>' +
    partTags +
    '</object>' +
    '<plate>' +
    '<metadata key="plater_id" value="1"/>' +
    '<metadata key="plater_name" value=""/>' +
    '<metadata key="locked" value="false"/>' +
    '<model_instance>' +
    '<metadata key="object_id" value="' + parentObjId + '"/>' +
    '<metadata key="instance_id" value="0"/>' +
    '<metadata key="identify_id" value="1"/>' +
    '</model_instance>' +
    '</plate>' +
    '</config>';
}

// yields the XML piece by piece: on very detailed images the whole thing
// is too long for a single string
function* mesh3MFChunks({ verts, tris }){
  const ROWS = 20000;
  yield '<mesh><vertices>';
  for (let i = 0; i < verts.length; i += ROWS*3){
    let xml = '';
    for (let v = i; v < Math.min(verts.length, i + ROWS*3); v += 3){
      xml += '<vertex x="' + verts[v].toFixed(6) + '" y="' + verts[v+1].toFixed(6) + '" z="' + verts[v+2].toFixed(6) + '"/>';
    }
    yield xml;
  }
  yield '</vertices><triangles>';
  for (let i = 0; i < tris.length; i += ROWS*3){
    let xml = '';
    for (let t = i; t < Math.min(tris.length, i + ROWS*3); t += 3){
      xml += '<triangle v1="' + tris[t] + '" v2="' + tris[t+1] + '" v3="' + tris[t+2] + '"/>';
    }
    yield xml;
  }
  yield '</triangles></mesh>';
}

// RFC4122 v4 UUID, used by the 3MF Production Extension below. Falls
// back to a Math.random()-based generator if crypto.randomUUID isn't
// available (older WebViews).
function makeUUID(){
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  let d = Date.now();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (d + Math.random()*16) % 16 | 0;
    d = Math.floor(d/16);
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

// builds a ready-to-download 3MF package (as a Blob) bundling every
// color layer as one colored *part* of a single multi-color object.
//
// Colors are assigned via <basematerials> -- part of the 3MF CORE
// spec, not an optional extension -- rather than the Materials-
// extension <m:colorgroup> used previously. basematerials is the
// mechanism 3MF was actually designed around for "this part is made
// of a distinct named material/filament with this color," and every
// compliant reader has to support it (colorgroup is newer/optional
// and support for using it to color a whole object, rather than paint
// a single mesh, is inconsistent across slicers -- which is why color
// wasn't sticking). Each layer becomes its own <base name="..."
// displaycolor="..."/> entry, so slicers that auto-create a filament
// per distinct material -- which is standard behavior -- will register
// one new filament per color and assign it to the matching part.
//
// Each color's mesh is still its own <object> (now pid/pindex points
// at the basematerials group), and none of those part-objects go into
// <build> directly -- they're nested under one parent object via
// <components>, with only the parent placed via a single <item>. That
// shape is what tells a slicer this is ONE multi-color object made of
// parts, rather than several unrelated objects sharing a plate.
//
// Every object/component/item still carries a Production Extension
// p:UUID and every placement (component + item) has an explicit
// identity transform, for the same "don't rely on defaults" reasons
// as before.
function layersTo3MF(layers, printWidthMM, thicknessMM, opts = {}){
  const baseThick = opts.baseThicknessMM > 0 ? opts.baseThicknessMM : 0;
  const exportLayers = baseThick > 0 && layers.length > 0
    ? [buildBasePlateLayer(layers[0].w, layers[0].h, { hex: opts.baseColor || '#111111', keychainHole: !!opts.keychainHole }), ...layers]
    : layers;
  const materialsId = 1;
  const baseTags = exportLayers.map((l, i) => {
    const label = escapeXml(l.name || ('Color ' + (i+1) + ' ' + l.hex.toUpperCase()));
    return '<base name="' + label + '" displaycolor="' + l.hex.toUpperCase() + 'FF"/>';
  }).join('');

  const componentTags = [];
  const partObjIds = [];
  exportLayers.forEach((layer, i) => {
    const objId = materialsId + 1 + i;
    partObjIds.push(objId);
    // identity transform on the component reference (row-major 4x3)
    componentTags.push('<component objectid="' + objId + '" p:UUID="' + makeUUID() + '" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>');
  });

  const parentObjId = materialsId + 1 + exportLayers.length;
  const parentObjectTag =
    '<object id="' + parentObjId + '" type="model" p:UUID="' + makeUUID() + '">' +
    '<components>' + componentTags.join('') + '</components>' +
    '</object>';

  function* modelXML(){
    yield '<?xml version="1.0" encoding="UTF-8"?>' +
      '<model unit="millimeter" xml:lang="en-US" ' +
      'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" ' +
      'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" ' +
      'requiredextensions="p">' +
      '<resources>' +
      '<basematerials id="' + materialsId + '">' + baseTags + '</basematerials>';
    for (let i = 0; i < exportLayers.length; i++){
      const layer = exportLayers[i];
      const layerThickness = layer.isBasePlate ? baseThick : thicknessMM;
      const layerZOffset = layer.isBasePlate ? 0 : baseThick;
      yield '<object id="' + partObjIds[i] + '" type="model" pid="' + materialsId + '" pindex="' + i + '" p:UUID="' + makeUUID() + '">';
      yield* mesh3MFChunks(buildSolidMesh(layer, printWidthMM, layerThickness, layerZOffset));
      yield '</object>';
    }
    yield parentObjectTag +
      '</resources>' +
      '<build p:UUID="' + makeUUID() + '">' +
      '<item objectid="' + parentObjId + '" p:UUID="' + makeUUID() + '" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>' +
      '</build>' +
      '</model>';
  }

  const contentTypesXML =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
    '<Default Extension="config" ContentType="application/octet-stream"/>' +
    '</Types>';

  const relsXML =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
    '</Relationships>';

  const projectSettingsConfig = buildProjectSettingsConfig(exportLayers, opts);
  const modelSettingsConfig = buildModelSettingsConfig(parentObjId, partObjIds, exportLayers);

  const files = [
    { name: '[Content_Types].xml', data: contentTypesXML },
    { name: '_rels/.rels', data: relsXML },
    { name: '3D/3dmodel.model', data: modelXML() },
    { name: 'Metadata/project_settings.config', data: projectSettingsConfig },
    { name: 'Metadata/model_settings.config', data: modelSettingsConfig }
  ];
  return makeZip(files);
}

export { buildProjectSettingsConfig, buildModelSettingsConfig, mesh3MFChunks, makeUUID, layersTo3MF };
