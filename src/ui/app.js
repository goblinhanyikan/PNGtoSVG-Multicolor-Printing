import { createI18n } from '../i18n/index.js';
import { vectorize, extractPixelPayload } from '../core/vectorize.js';
import { runVectorizeAsync, cancelVectorize } from '../core/worker-client.js';
import { activeLayers, mergeColorLayers } from '../core/layers.js';
import { buildBasePlateLayer } from '../geometry/base-plate.js';
import { layerToSTL } from '../exporters/stl.js';
import { layersTo3MF } from '../exporters/threemf.js';
import { makeZip } from '../exporters/zip.js';
import { renderIsometric3DPreview } from '../exporters/preview3d.js';

export function initApp() {
  const { t, applyLang, getLang } = createI18n();
  const $ = id => document.getElementById(id);
  const fileInput = $('file'), drop = $('drop'), run = $('run'), dl = $('dl');
  const colorsSlider = $('colors'), sizeSlider = $('size'), alphaSlider = $('alpha');
  const threshSlider = $('thresh'), smoothSlider = $('smooth'), depixelSlider = $('depixel'), modeSelect = $('mode');
  const colorField = $('colorField'), monoField = $('monoField'), modeField = $('modeField');
  const srcStage = $('srcStage'), outStage = $('outStage'), status = $('status');
  const readout = $('readout'), codeToggle = $('codeToggle'), codeBox = $('codeBox');
  const printFriendly = $('printFriendly'), printFriendlyColorsField = $('printFriendlyColorsField');
  const layersPanel = $('layersPanel'), layersGrid = $('layersGrid');

  let sourceImg = null;
  let lastSVG = null;
  let lastLayers = [];
  let preview3D = false;

  const printFriendlyColorsSlider = $('printFriendlyColors');

  // Labels and field visibility are always derived from the controls, never
  // the other way round: browsers restore form values on back/refresh without
  // firing change events, which used to leave the panel out of step with them.
  function syncControls(){
    $('colorsVal').textContent = colorsSlider.value;
    $('sizeVal').textContent = sizeSlider.value;
    $('alphaVal').textContent = alphaSlider.value;
    $('threshVal').textContent = threshSlider.value;
    $('smoothVal').textContent = parseFloat(smoothSlider.value).toFixed(1);
    $('depixelVal').textContent = depixelSlider.value;
    $('printFriendlyColorsVal').textContent = printFriendlyColorsSlider.value;

    const pf = printFriendly.checked;
    if (pf) modeSelect.value = 'color';
    const isMono = modeSelect.value === 'mono';
    printFriendlyColorsField.style.display = pf ? 'block' : 'none';
    $('stlDimsField').style.display = pf ? 'block' : 'none';
    modeField.style.display = pf ? 'none' : 'block';
    colorField.style.display = (pf || isMono) ? 'none' : 'block';
    monoField.style.display = (!pf && isMono) ? 'block' : 'none';
    if (!pf) layersPanel.style.display = 'none';
    $('basePlateOpts').style.display = $('addBasePlate').checked ? 'block' : 'none';
    if (lastSVG) $('staleHint').style.display = 'block';
  }
  [colorsSlider, sizeSlider, alphaSlider, threshSlider, smoothSlider, depixelSlider, printFriendlyColorsSlider]
    .forEach(el => { el.oninput = syncControls; });
  modeSelect.onchange = syncControls;
  printFriendly.onchange = syncControls;
  $('addBasePlate').onchange = syncControls;
  syncControls();
  window.addEventListener('pageshow', syncControls);

  // reads a millimeter field; anything that isn't a positive number is
  // replaced by the default, visibly, so the exported size is never a surprise
  function readMM(id, fallback){
    const el = $(id);
    const v = parseFloat(el.value);
    if (v > 0 && isFinite(v)) return v;
    el.value = fallback;
    return fallback;
  }
  const printWidth = () => readMM('stlWidth', 100);
  const printThickness = () => readMM('stlThickness', 0.4);
  const getBaseOpts = () => $('addBasePlate').checked ? {
    baseThicknessMM: readMM('baseThickness', 1.2),
    baseColor: $('baseColor').value || '#111111',
    keychainHole: $('keychainHole').checked
  } : { baseThicknessMM: 0, baseColor: '#111111', keychainHole: false };
  $('stlWidth').onchange = printWidth;
  $('stlThickness').onchange = printThickness;

  function printFriendlyColorCount(){
    return parseInt(printFriendlyColorsSlider.value, 10);
  }

  drop.onclick = () => fileInput.click();
  drop.onkeydown = e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('drag'); };
  drop.ondragleave = () => drop.classList.remove('drag');
  drop.ondrop = e => {
    e.preventDefault(); drop.classList.remove('drag');
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  };
  fileInput.onchange = () => {
    if (fileInput.files[0]) handleFile(fileInput.files[0]);
    // without this, re-picking the same file (e.g. after editing it) fires no event
    fileInput.value = '';
  };
  // a drop that misses the box must not make the browser navigate to the image
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());

  function resetOutput(placeholderKey){
    lastSVG = null;
    lastLayers = [];
    preview3D = false;
    $('previewModeBtn').style.display = 'none';
    $('previewModeBtn').textContent = '3D';
    outStage.innerHTML = '<div class="placeholder" data-i18n="' + placeholderKey + '">' + t(placeholderKey) + '</div>';
    readout.style.display = 'none';
    $('staleHint').style.display = 'none';
    codeToggle.style.display = 'none';
    codeBox.style.display = 'none';
    codeBox.value = '';
    dl.style.display = 'none';
    layersPanel.style.display = 'none';
    layersGrid.innerHTML = '';
  }

  let sourceUrl = null;
  let loadId = 0;
  function handleFile(file){
    const id = ++loadId;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (id !== loadId){ URL.revokeObjectURL(url); return; } // a newer file was picked meanwhile
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      sourceUrl = url;
      sourceImg = img;
      $('fileMsg').style.display = 'none';
      srcStage.innerHTML = '';
      const preview = document.createElement('img');
      preview.src = url;
      srcStage.appendChild(preview);
      run.disabled = false;
      resetOutput('placeholderAwaiting');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      if (id === loadId) $('fileMsg').style.display = 'block';
    };
    img.src = url;
  }

  // ---------------------------------------------------------------
  (function restore(){
    try{
      const savedLang = localStorage.getItem('r2v_lang');
      applyLang(savedLang === 'tr' ? 'tr' : 'en');
    }catch(e){ applyLang('en'); }
  })();

  $('langToggle').onclick = () => applyLang(getLang() === 'en' ? 'tr' : 'en');

  // ---------------------------------------------------------------
  run.onclick = () => {
    if (!sourceImg) return;
    run.disabled = true;
    status.innerHTML = '<span class="spin"></span><span data-i18n="statusTracing">' + t('statusTracing') + '</span>';
    setTimeout(async () => {
      try {
        const pf = printFriendly.checked;
        const mode = pf ? 'color' : modeSelect.value;
        const k = pf ? printFriendlyColorCount() : parseInt(colorsSlider.value, 10);
        const opts = {
          mode,
          k,
          maxDim: parseInt(sizeSlider.value, 10),
          alphaCutoff: parseInt(alphaSlider.value, 10),
          threshold: parseInt(threshSlider.value, 10),
          invert: $('invert').checked,
          ink: $('ink').value,
          smooth: parseFloat(smoothSlider.value),
          depixel: parseInt(depixelSlider.value, 10)
        };
        const payload = extractPixelPayload(sourceImg, opts);
        const result = await runVectorizeAsync(payload, opts);
        status.textContent = '';
        if (!result.layers.length){
          resetOutput('placeholderEmpty');
          run.disabled = false;
          return;
        }
        lastSVG = result.svgString;
        lastLayers = result.layers;
        preview3D = false;
        $('previewModeBtn').style.display = 'inline-block';
        $('previewModeBtn').textContent = '3D';
        outStage.innerHTML = result.svgString;
        // curves are worth seeing large, even if the image is only a few pixels wide
        outStage.classList.toggle('curves', parseInt(depixelSlider.value, 10) > 0);
        readout.style.display = 'grid';
        $('staleHint').style.display = 'none';
        $('rColors').textContent = result.stats.colors;
        $('rPaths').textContent = result.stats.paths;
        $('rNodes').textContent = result.stats.nodes;
        $('rSize').textContent = result.stats.w + '×' + result.stats.h;
        codeToggle.style.display = 'block';
        codeToggle.setAttribute('data-i18n','toggleShow');
        codeToggle.textContent = t('toggleShow');
        codeBox.style.display = 'none';
        codeBox.value = result.svgString;
        dl.style.display = 'block';

        if (pf) renderLayers(result.layers); else layersPanel.style.display = 'none';
      } catch(err){
        console.error(err);
        status.textContent = '';
        resetOutput('placeholderFailed');
      }
      run.disabled = false;
    }, 30);
  };

  function renderLayers(layers){
    layersGrid.innerHTML = '';
    $('exportMsg').style.display = 'none';
    layers.forEach((layer, i) => {
      const card = document.createElement('div');
      card.className = 'layer-card';

      const stage = document.createElement('div');
      stage.className = 'layer-stage';
      stage.innerHTML = layer.svgString;
      card.appendChild(stage);

      const meta = document.createElement('div');
      meta.className = 'layer-meta';
      const swatch = document.createElement('div');
      swatch.className = 'layer-swatch';
      swatch.style.background = layer.hex;
      const hexLabel = document.createElement('span');
      hexLabel.className = 'layer-hex';
      hexLabel.textContent = layer.hex;
      meta.appendChild(swatch);
      meta.appendChild(hexLabel);
      card.appendChild(meta);

      const incLabel = document.createElement('label');
      incLabel.className = 'layer-toggle';
      const incCheck = document.createElement('input');
      incCheck.type = 'checkbox';
      incCheck.checked = layer.enabled !== false;
      card.classList.toggle('disabled', !incCheck.checked);
      incCheck.onchange = () => {
        layer.enabled = incCheck.checked;
        card.classList.toggle('disabled', !incCheck.checked);
      };
      const incText = document.createElement('span');
      incText.setAttribute('data-i18n', 'layerInclude');
      incText.textContent = t('layerInclude');
      incLabel.appendChild(incCheck);
      incLabel.appendChild(incText);
      card.appendChild(incLabel);

      if (layers.length > 1){
        const mergeSel = document.createElement('select');
        mergeSel.className = 'layer-merge';
        const placeholderOpt = document.createElement('option');
        placeholderOpt.value = '';
        placeholderOpt.textContent = t('layerMergeInto');
        mergeSel.appendChild(placeholderOpt);
        layers.forEach((other, j) => {
          if (j === i) return;
          const opt = document.createElement('option');
          opt.value = String(j);
          opt.textContent = (j + 1) + ': ' + other.hex;
          mergeSel.appendChild(opt);
        });
        mergeSel.onchange = () => {
          const targetIdx = parseInt(mergeSel.value, 10);
          if (Number.isInteger(targetIdx)){
            lastLayers = mergeColorLayers(lastLayers, i, targetIdx);
            renderLayers(lastLayers);
          }
        };
        card.appendChild(mergeSel);
      }

      const btnRow = document.createElement('div');
      btnRow.style.display = 'flex';
      btnRow.style.gap = '6px';

      const svgBtn = document.createElement('button');
      svgBtn.className = 'layer-dl-btn';
      svgBtn.style.flex = '1';
      setLabel(svgBtn, 'layerDlSvg', 'tt_layerSvg');
      svgBtn.onclick = () => {
        const blob = new Blob([layer.svgString], {type:'image/svg+xml'});
        downloadBlob(blob, 'vectorized-color' + (i+1) + '-' + layer.hex.replace('#','') + '.svg');
      };
      btnRow.appendChild(svgBtn);

      const stlBtn = document.createElement('button');
      stlBtn.className = 'layer-dl-btn';
      stlBtn.style.flex = '1';
      setLabel(stlBtn, 'layerDlStl', 'tt_layerStl');
      stlBtn.onclick = () => tryExport(() => {
        const blob = new Blob([layerToSTL(layer, printWidth(), printThickness())], {type:'model/stl'});
        downloadBlob(blob, 'vectorized-color' + (i+1) + '-' + layer.hex.replace('#','') + '.stl');
      });
      btnRow.appendChild(stlBtn);

      card.appendChild(btnRow);

      layersGrid.appendChild(card);
    });
    layersPanel.style.display = 'block';
  }

  // text + tooltip that keep following the language toggle
  function setLabel(el, textKey, titleKey){
    el.setAttribute('data-i18n', textKey);
    el.setAttribute('data-i18n-title', titleKey);
    el.textContent = t(textKey);
    el.title = t(titleKey);
  }

  // runs an export and tells the user if it failed
  function tryExport(fn){
    $('exportMsg').style.display = 'none';
    try {
      fn();
    } catch(err){
      console.error(err);
      $('exportMsg').style.display = 'block';
    }
  }

  function downloadBlob(blob, filename){
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    // the download starts asynchronously; revoking right away can cancel it
    setTimeout(() => URL.revokeObjectURL(url), 40000);
  }

  function wireExportAll(btn, labelKey, busyKey, build){
    btn.onclick = () => {
      if (!lastLayers.length) return;
      btn.disabled = true;
      btn.textContent = t(busyKey);
      setTimeout(() => {
        tryExport(build);
        btn.disabled = false;
        btn.textContent = t(labelKey);
      }, 30);
    };
  }

  wireExportAll($('dlAllStl'), 'downloadAllStl', 'buildingZip', () => {
    const selected = activeLayers(lastLayers);
    if (!selected.length) throw new Error('No active layers selected');
    const widthMM = printWidth(), thicknessMM = printThickness(), base = getBaseOpts();
    const files = [];
    if (base.baseThicknessMM > 0){
      const baseLayer = buildBasePlateLayer(selected[0].w, selected[0].h, {
        hex: base.baseColor, keychainHole: base.keychainHole
      });
      files.push({
        name: '00-base-plate-' + base.baseColor.replace('#','') + '.stl',
        data: (function*(){ yield layerToSTL(baseLayer, widthMM, base.baseThicknessMM, 0); })()
      });
    }
    selected.forEach((layer, i) => {
      files.push({
        name: 'color' + (i+1) + '-' + layer.hex.replace('#','') + '.stl',
        data: (function*(){ yield layerToSTL(layer, widthMM, thicknessMM, base.baseThicknessMM); })()
      });
    });
    downloadBlob(makeZip(files), 'vectorized-layers-stl.zip');
  });

  wireExportAll($('dlAll3mf'), 'downloadAll3mf', 'building3mf', () => {
    const selected = activeLayers(lastLayers);
    if (!selected.length) throw new Error('No active layers selected');
    const base = getBaseOpts();
    downloadBlob(
      layersTo3MF(selected, printWidth(), printThickness(), {
        filamentType: $('filamentType').value,
        ...base
      }),
      'vectorized-layers.3mf'
    );
  });

  $('previewModeBtn').onclick = () => {
    if (!lastSVG || !lastLayers.length) return;
    preview3D = !preview3D;
    $('previewModeBtn').textContent = preview3D ? '2D' : '3D';
    if (preview3D){
      const selected = activeLayers(lastLayers);
      outStage.innerHTML = selected.length
        ? renderIsometric3DPreview(selected, printWidth(), printThickness(), getBaseOpts())
        : lastSVG;
    } else {
      outStage.innerHTML = lastSVG;
    }
  };

  codeToggle.onclick = () => {
    const showing = codeBox.style.display === 'block';
    codeBox.style.display = showing ? 'none' : 'block';
    codeToggle.setAttribute('data-i18n', showing ? 'toggleShow' : 'toggleHide');
    codeToggle.textContent = showing ? t('toggleShow') : t('toggleHide');
  };

  dl.onclick = () => {
    if (!lastSVG) return;
    downloadBlob(new Blob([lastSVG], {type:'image/svg+xml'}), 'vectorized.svg');
  };
}
