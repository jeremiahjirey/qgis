(function () {
  'use strict';

  /* =========================================================================
   * KONFIGURASI UTAMA (Mudah Diedit)
   * ========================================================================= */
  const CONFIG = {
    namaKecamatan: 'Kalibagor',
    kodeWilayah: '33.02.10', // Terbaca otomatis dari KecamatanKalibagorKECAMATAN_PL_2.js
    kabupaten: 'Kab. Banyumas',
    provinsi: 'Jawa Tengah',
    defaultMode: 'admin',
    defaultBasemap: 'google', // 'google' | 'osm' | 'satellite'

    // 4 Kartu Statistik Hero — ubah ke null jika ingin memakai angka GeoJSON otomatis
    heroStats: {
      luasWilayah: '35,73 km²', // Ubah ke null untuk otomatis dari GeoJSON (40,52 km²)
      jumlahDesa: '12 Desa',
      jumlahPenduduk: '58.785 jiwa', // Ubah ke null untuk otomatis dari jml_pddk 4 desa (23.215 jiwa)
      kepadatan: '1.333 jiwa/km²'
    },

    desaColors: {
      'Wlahar Wetan': { fill: '#f9a8d4', stroke: '#db2777', label: '#9d174d' },
      'Kaliori': { fill: '#f472b6', stroke: '#be185d', label: '#831843' },
      'Suro': { fill: '#f5d0fe', stroke: '#c026d3', label: '#86198f' },
      'Srowot': { fill: '#fbcfe8', stroke: '#ec4899', label: '#9d174d' }
    },

    choroplethRamp: [
      { min: 8000, fill: '#be185d', stroke: '#831843', label: '> 8.000 jiwa' },
      { min: 4400, fill: '#ec4899', stroke: '#9d174d', label: '4.400 – 8.000 jiwa' },
      { min: 4000, fill: '#f472b6', stroke: '#be185d', label: '4.000 – 4.399 jiwa' },
      { min: 1, fill: '#fbcfe8', stroke: '#db2777', label: '< 4.000 jiwa' }
    ],
    noDataStyle: { fill: '#f3e8ee', stroke: '#b38ba0', label: 'Belum tersedia' }
  };

  // State global dideklarasikan di awal agar tidak terkena TDZ
  let currentMode = CONFIG.defaultMode;
  let selectedDesaKey = null;

  /* =========================================================================
   * HELPER UTILITAS
   * ========================================================================= */
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  const titleCase = (s) => {
    if (!s) return '';
    return String(s)
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const fmtNum = (n, decimals = 0) => {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '-';
    return n.toLocaleString('id-ID', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  };

  const getData = (name) => {
    const d = window[name];
    if (!d || d.type !== 'FeatureCollection' || !Array.isArray(d.features)) {
      return { type: 'FeatureCollection', features: [] };
    }
    return d;
  };

  // Hitung luas poligon spherical geodesic (km²)
  const EARTH_RADIUS = 6378137;
  const ringAreaM2 = (coords) => {
    let area = 0;
    if (!Array.isArray(coords) || coords.length < 3) return 0;
    for (let i = 0; i < coords.length - 1; i++) {
      const p1 = coords[i];
      const p2 = coords[i + 1];
      if (!p1 || !p2) continue;
      area +=
        (((p2[0] - p1[0]) * Math.PI) / 180) *
        (2 + Math.sin((p1[1] * Math.PI) / 180) + Math.sin((p2[1] * Math.PI) / 180));
    }
    return Math.abs((area * EARTH_RADIUS * EARTH_RADIUS) / 2);
  };

  const geomAreaKm2 = (geom) => {
    if (!geom || !geom.coordinates) return 0;
    let total = 0;
    const polys =
      geom.type === 'MultiPolygon'
        ? geom.coordinates
        : geom.type === 'Polygon'
          ? [geom.coordinates]
          : [];
    for (const poly of polys) {
      if (!poly || !poly.length) continue;
      total += ringAreaM2(poly[0]);
      for (let i = 1; i < poly.length; i++) total -= ringAreaM2(poly[i]);
    }
    return total / 1e6;
  };

  // Hitung panjang garis Haversine (km)
  const haversineM = (a, b) => {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(b[1] - a[1]);
    const dLon = toRad(b[0] - a[0]);
    const lat1 = toRad(a[1]);
    const lat2 = toRad(b[1]);
    const h =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(h));
  };

  const geomLengthKm = (geom) => {
    if (!geom || !geom.coordinates) return 0;
    let total = 0;
    const lines =
      geom.type === 'MultiLineString'
        ? geom.coordinates
        : geom.type === 'LineString'
          ? [geom.coordinates]
          : [];
    for (const line of lines) {
      for (let i = 0; i < line.length - 1; i++) {
        total += haversineM(line[i], line[i + 1]);
      }
    }
    return total / 1000;
  };

  const classifyGeom = (type) => {
    if (!type) return null;
    if (type.includes('Point')) return 'POINT';
    if (type.includes('Line')) return 'LINE';
    if (type.includes('Polygon')) return 'POLYGON';
    return null;
  };

  const buildPopupHtml = (category, title, rows) => {
    const rowsHtml = rows
      .filter((r) => r && r.value !== null && r.value !== undefined && String(r.value).trim() !== '')
      .map(
        (r) =>
          `<div class="popup-row"><span class="popup-row-label">${esc(r.label)}</span><span class="popup-row-val">${esc(r.value)}</span></div>`
      )
      .join('');
    return `
      <div>
        <div class="popup-header">
          <div class="popup-cat">${esc(category)}</div>
          <div class="popup-title">${esc(title || 'Tanpa Nama')}</div>
        </div>
        <div class="popup-body">${rowsHtml || '<div class="text-xs text-center opacity-70">Tidak ada atribut tambahan.</div>'}</div>
      </div>
    `;
  };

  const showToast = (msg) => {
    const el = document.getElementById('soft-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('show'), 2500);
  };

  const getChoroplethStyle = (pop) => {
    if (pop === null || pop === undefined || Number.isNaN(pop) || pop <= 0) {
      return CONFIG.noDataStyle;
    }
    for (const step of CONFIG.choroplethRamp) {
      if (pop >= step.min) return step;
    }
    return CONFIG.choroplethRamp[CONFIG.choroplethRamp.length - 1];
  };

  const makePoiIcon = (markerFile, color, faFallback) => {
    if (markerFile) {
      return L.divIcon({
        className: 'custom-poi-div-icon',
        html: `<div class="poi-pin" style="--pin-color:${esc(color)}"><img src="markers/${encodeURIComponent(markerFile)}" alt="" loading="lazy"></div>`,
        iconSize: [25, 25],
        iconAnchor: [12.5, 12.5],
        popupAnchor: [0, -14]
      });
    }
    return L.divIcon({
      className: 'custom-poi-div-icon',
      html: `<div class="poi-pin" style="--pin-color:${esc(color)}"><i class="fas ${esc(faFallback || 'fa-map-pin')} poi-pin-icon"></i></div>`,
      iconSize: [25, 25],
      iconAnchor: [12.5, 12.5],
      popupAnchor: [0, -14]
    });
  };

  /* =========================================================================
   * DEFINISI 33 LAYER DATA/*.JS AKTIF (4 DESA DETAIL)
   * ========================================================================= */
  const DESA_META = [
    { key: 'Wlahar Wetan', varName: 'json_DesaWlaharWetan_6', file: 'DesaWlaharWetan_6.js' },
    { key: 'Kaliori', varName: 'json_DesaKaliori_9', file: 'DesaKaliori_9.js' },
    { key: 'Suro', varName: 'json_DesaSuro_8', file: 'DesaSuro_8.js' },
    { key: 'Srowot', varName: 'json_DesaSrowot_7', file: 'DesaSrowot_7.js' }
  ];

  const ROAD_LAYERS_META = [
    { id: 'provinsi', label: 'Jalan Provinsi', varName: 'json_JalanProvinsi_11', nameProp: 'NJP', lenProp: 'LJP', color: '#be185d', weight: 4 },
    { id: 'kabupaten', label: 'Jalan Kabupaten', varName: 'json_JalanKabupaten_12', nameProp: 'NJK', lenProp: 'LJK', color: '#db2777', weight: 3 },
    { id: 'desa', label: 'Jalan Desa', varName: 'json_JalanDesa_13', nameProp: 'NJD', lenProp: 'LJD', color: '#ec4899', weight: 2.6 },
    { id: 'rw', label: 'Jalan RW', varName: 'json_JalanRW_15', nameProp: 'NJRW', lenProp: 'LJRW', color: '#f472b6', weight: 2 },
    { id: 'rt', label: 'Jalan RT', varName: 'json_JalanRT_14', nameProp: 'NJRT', lenProp: 'LJRT', color: '#f9a8d4', weight: 1.5, dashArray: '4 3' },
    { id: 'overture_road', label: 'Jalan Umum (Overture)', varName: 'json_jalan_umumoverture_transportation_20261215_105559_34', nameProp: 'names.primary', lenProp: null, color: '#9d7a8c', weight: 1.25, opacity: 0.62 }
  ];

  const POI_LAYERS_META = [
    { id: 'pendidikan', group: 'Layanan', label: 'Pendidikan', varName: 'json_PointPendidkan_18', marker: 'PointPendidkan_18.svg', color: '#db2777', nameKeys: ['Nama', 'nama'] },
    { id: 'kesehatan', group: 'Layanan', label: 'Kesehatan', varName: 'json_PointKesehatan_20', marker: 'PointKesehatan_20.svg', color: '#e11d48', nameKeys: ['Nama', 'nama'] },
    { id: 'pemerintahan', group: 'Layanan', label: 'Pemerintahan', varName: 'json_PointPemrintahan_29', marker: 'PointPemrintahan_29.svg', color: '#9d174d', nameKeys: ['Nama', 'nama'] },
    { id: 'fasum', group: 'Layanan', label: 'Fasilitas Umum', varName: 'json_pointfasilitasumum_19', marker: 'pointfasilitasumum_19.svg', color: '#ec4899', nameKeys: ['nama tempa', 'nama', 'Nama'] },
    { id: 'ibadah_muslim', group: 'Ibadah', label: 'Ibadah Muslim', varName: 'json_pointtempatibadahmuslim_25', marker: 'pointtempatibadahmuslim_25.svg', color: '#be185d', nameKeys: ['nama', 'Nama'] },
    { id: 'ibadah_kristen', group: 'Ibadah', label: 'Ibadah Kristen', varName: 'json_pointtempatibadahkristen_22', marker: 'pointtempatibadahkristen_22.svg', color: '#c026d3', nameKeys: ['nama', 'Nama'] },
    { id: 'perbelanjaan', group: 'Ekonomi', label: 'Perbelanjaan', varName: 'json_PointPerbelanjaan_21', marker: 'PointPerbelanjaan_21.svg', color: '#f43f5e', nameKeys: ['Nama', 'nama'] },
    { id: 'warung', group: 'Ekonomi', label: 'Warung Makan', varName: 'json_pointwarungmakan_30', marker: 'pointwarungmakan_30.svg', color: '#fb7185', nameKeys: ['nama', 'Nama'] },
    { id: 'usaha', group: 'Ekonomi', label: 'Usaha / UMKM', varName: 'json_pointusaha_24', marker: 'pointusaha_24.svg', color: '#db2777', nameKeys: ['nama', 'Nama'] },
    { id: 'jasa', group: 'Ekonomi', label: 'Jasa', varName: 'json_PointJasa_23', marker: 'PointJasa_23.svg', color: '#a21caf', nameKeys: ['Nama', 'nama'] },
    { id: 'perusahaan', group: 'Ekonomi', label: 'Perusahaan', varName: 'json_PointPerusahaan_28', marker: 'PointPerusahaan_28.svg', color: '#831843', nameKeys: ['NB', 'nama', 'Nama'] },
    { id: 'wisata', group: 'Ekonomi', label: 'Wisata', varName: 'json_pointwisata_27', marker: 'pointwisata_27.svg', color: '#ec4899', nameKeys: ['nama', 'Nama'] },
    { id: 'peternakan', group: 'Ekonomi', label: 'Peternakan', varName: 'json_pointpeternakan_31', marker: 'pointpeternakan_31.svg', color: '#9f1239', nameKeys: ['nama', 'Nama'] },
    { id: 'rumah', group: 'Permukiman', label: 'Titik Rumah', varName: 'json_pointrumah_26', marker: 'pointrumah_26.svg', color: '#f472b6', nameKeys: ['nama', 'Nama'] }
  ];

  // 32 layer primer aktif (DesaKalioriKEL_DESA_PL_1 dimuat sebagai referensi batas, tidak dihitung ganda)
  const ALL_PRIMARY_VARS = [
    'json_KecamatanKalibagorKECAMATAN_PL_2',
    'json_polygonsawah_3',
    'json_polygonmakam_4',
    'json_BatasWilayahRW_5',
    'json_DesaWlaharWetan_6',
    'json_DesaSrowot_7',
    'json_DesaSuro_8',
    'json_DesaKaliori_9',
    'json_JalanProvinsi_11',
    'json_JalanKabupaten_12',
    'json_JalanDesa_13',
    'json_JalanRT_14',
    'json_JalanRW_15',
    'json_sungai_16',
    'json_pointmakam_17',
    'json_PointPendidkan_18',
    'json_pointfasilitasumum_19',
    'json_PointKesehatan_20',
    'json_PointPerbelanjaan_21',
    'json_pointtempatibadahkristen_22',
    'json_PointJasa_23',
    'json_pointusaha_24',
    'json_pointtempatibadahmuslim_25',
    'json_pointrumah_26',
    'json_pointwisata_27',
    'json_PointPerusahaan_28',
    'json_PointPemrintahan_29',
    'json_pointwarungmakan_30',
    'json_pointpeternakan_31',
    'json_overture_buildings_20261215_105549_32',
    'json_pointbangunan_33',
    'json_jalan_umumoverture_transportation_20261215_105559_34'
  ];

  /* =========================================================================
   * INISIALISASI PETA LEAFLET & BASEMAPS (BEBAS WATERMARK, TANPA CARTODB)
   * ========================================================================= */
  const map = L.map('map', {
    center: [-7.4928, 109.3008],
    zoom: 13,
    zoomControl: false,
    preferCanvas: true,
    scrollWheelZoom: false,
    maxZoom: 21,
    minZoom: 10
  });

  // Aktifkan zoom scroll saat peta diklik / difokuskan agar tidak mengganggu scroll halaman
  const mapShell = document.getElementById('map-portal-shell');
  const scrollHint = document.getElementById('scroll-hint-pill');
  map.on('click focus', () => {
    if (!map.scrollWheelZoom.enabled()) {
      map.scrollWheelZoom.enable();
      if (scrollHint) scrollHint.classList.remove('show');
    }
  });
  if (mapShell) {
    mapShell.addEventListener('mouseleave', () => {
      if (!document.fullscreenElement) map.scrollWheelZoom.disable();
    });
    mapShell.addEventListener(
      'wheel',
      () => {
        if (!map.scrollWheelZoom.enabled() && scrollHint) {
          scrollHint.classList.add('show');
          clearTimeout(mapShell._hintTimer);
          mapShell._hintTimer = setTimeout(() => scrollHint.classList.remove('show'), 1800);
        }
      },
      { passive: true }
    );
  }

  // Z-index pane agar urutan layer rapi
  map.createPane('paneKecamatan');
  map.getPane('paneKecamatan').style.zIndex = 310;
  map.createPane('paneDesa');
  map.getPane('paneDesa').style.zIndex = 330;
  map.createPane('paneLanduse');
  map.getPane('paneLanduse').style.zIndex = 360;
  map.createPane('paneRoads');
  map.getPane('paneRoads').style.zIndex = 410;
  map.createPane('paneRivers');
  map.getPane('paneRivers').style.zIndex = 420;
  map.createPane('paneHighlight');
  map.getPane('paneHighlight').style.zIndex = 460;
  map.createPane('panePoi');
  map.getPane('panePoi').style.zIndex = 500;

  const basemaps = {
    google: L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      attribution: '&copy; Google Maps',
      maxZoom: 21
    }),
    osm: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      maxZoom: 19
    }),
    satellite: L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
      attribution: '&copy; Google Satellite',
      maxZoom: 21
    })
  };

  let activeBasemapKey = CONFIG.defaultBasemap;
  basemaps[activeBasemapKey].addTo(map);

  // Skala metrik Leaflet ke container custom kiri bawah
  const scaleControl = L.control.scale({ metric: true, imperial: false, maxWidth: 105 }).addTo(map);
  const scaleSlot = document.getElementById('leaflet-scale-slot');
  if (scaleSlot && scaleControl.getContainer()) {
    scaleSlot.appendChild(scaleControl.getContainer());
  }

  /* =========================================================================
   * PENGOLAHAN DATA & STATISTIK OTOMATIS DARI GEOJSON
   * ========================================================================= */
  const kecData = getData('json_KecamatanKalibagorKECAMATAN_PL_2');
  const kecProps = (kecData.features[0] && kecData.features[0].properties) || {};
  const kecAreaKm2 = kecData.features.reduce((sum, f) => sum + geomAreaKm2(f.geometry), 0);
  const kodeWilayahDisplay = kecProps.kode_kec || CONFIG.kodeWilayah;

  const geomCounts = { POINT: 0, LINE: 0, POLYGON: 0 };
  for (const vName of ALL_PRIMARY_VARS) {
    const gj = getData(vName);
    for (const f of gj.features) {
      const cls = classifyGeom(f && f.geometry && f.geometry.type);
      if (cls) geomCounts[cls] += 1;
    }
  }

  let totalRoadKm = 0;
  let totalRoadSegs = 0;
  for (const rMeta of ROAD_LAYERS_META) {
    const gj = getData(rMeta.varName);
    totalRoadSegs += gj.features.length;
    for (const f of gj.features) totalRoadKm += geomLengthKm(f.geometry);
  }

  let totalPoiCount = 0;
  for (const pMeta of POI_LAYERS_META) {
    totalPoiCount += getData(pMeta.varName).features.length;
  }
  const pointBangunanData = getData('json_pointbangunan_33');
  const totalBangunanCount = pointBangunanData.features.length;
  const overtureBldgData = getData('json_overture_buildings_20261215_105549_32');

  let totalPopRecorded = 0;
  let desaWithPop = 0;
  const desaRecords = DESA_META.map((m) => {
    const gj = getData(m.varName);
    const feat = gj.features[0];
    const props = (feat && feat.properties) || {};
    const areaKm2 = feat ? geomAreaKm2(feat.geometry) : 0;
    const rawPop = props.jml_pddk;
    const pop = rawPop !== undefined && rawPop !== null && rawPop !== '' ? parseInt(rawPop, 10) : null;
    if (Number.isFinite(pop)) {
      totalPopRecorded += pop;
      desaWithPop += 1;
    }
    const density = pop && areaKm2 > 0 ? Math.round(pop / areaKm2) : null;
    return {
      ...m,
      geojson: gj,
      feature: feat,
      props,
      displayName: props.ori_name || m.key,
      fullName: props.nama || `Desa ${m.key}`,
      kodeDesa: props.kode_kd || '-',
      areaKm2,
      pop: Number.isFinite(pop) ? pop : null,
      density
    };
  });

  /* =========================================================================
   * PEMBUATAN LAYER LEAFLET
   * ========================================================================= */
  const kecLayer = L.geoJSON(kecData, {
    pane: 'paneKecamatan',
    style: {
      color: '#be185d',
      weight: 2.8,
      dashArray: '8 6',
      fillColor: '#fdf2f8',
      fillOpacity: 0.32
    },
    interactive: false
  }).addTo(map);

  const fullBounds = kecLayer.getBounds().isValid()
    ? kecLayer.getBounds()
    : L.latLngBounds([[-7.534, 109.223], [-7.451, 109.378]]);

  const highlightGroup = L.layerGroup().addTo(map);
  const desaAdminGroup = L.layerGroup();
  const desaLayerMap = {};
  const desaLabels = [];

  function styleDesaFeature(d, mode) {
    const palette = CONFIG.desaColors[d.key] || { fill: '#fbcfe8', stroke: '#ec4899' };
    if (mode === 'kepadatan') {
      const ch = getChoroplethStyle(d.pop);
      return { color: ch.stroke, weight: 2, fillColor: ch.fill, fillOpacity: 0.78 };
    }
    if (mode === 'bangunan' || mode === 'fasilitas') {
      return { color: palette.stroke, weight: 1.5, dashArray: '4 4', fillColor: palette.fill, fillOpacity: 0.16 };
    }
    return { color: palette.stroke, weight: 2.2, fillColor: palette.fill, fillOpacity: 0.58 };
  }

  function buildDesaPopup(d) {
    const p = d.props || {};
    return buildPopupHtml('Batas Desa', p.nama || d.fullName, [
      { label: 'Desa (kel_desa)', value: p.kel_desa || d.displayName },
      { label: 'Kecamatan', value: p.kecamata || CONFIG.namaKecamatan },
      { label: 'Kabupaten / Kota', value: p.kab_kota || 'Banyumas' },
      { label: 'Provinsi', value: p.provinsi || CONFIG.provinsi },
      { label: 'Kode Desa', value: d.kodeDesa },
      { label: 'Penduduk (jml_pddk)', value: d.pop !== null ? `${fmtNum(d.pop)} jiwa` : 'Belum tersedia' },
      { label: 'Luas (Geodesic)', value: `${fmtNum(d.areaKm2, 2)} km²` },
      { label: 'Kepadatan Estimasi', value: d.density !== null ? `${fmtNum(d.density)} jiwa/km²` : '-' },
      { label: 'Label Wilayah', value: p.label || '' }
    ]);
  }

  for (const d of desaRecords) {
    if (!d.feature) continue;
    const lyr = L.geoJSON(d.geojson, {
      pane: 'paneDesa',
      style: () => styleDesaFeature(d, currentMode),
      onEachFeature: (_feature, layer) => {
        layer.on({
          mouseover: (e) => {
            if (selectedDesaKey !== d.key) {
              e.target.setStyle({ weight: 3, fillOpacity: Math.min(0.85, (e.target.options.fillOpacity || 0.55) + 0.16) });
            }
          },
          mouseout: (e) => {
            if (selectedDesaKey !== d.key) {
              e.target.setStyle(styleDesaFeature(d, currentMode));
            }
          },
          click: (e) => {
            L.DomEvent.stopPropagation(e);
            selectDesa(d.key, true);
          }
        });
      }
    });
    desaLayerMap[d.key] = lyr;
    desaAdminGroup.addLayer(lyr);

    const center = lyr.getBounds().getCenter();
    const labelMarker = L.tooltip({
      permanent: true,
      direction: 'center',
      className: 'desa-label-tooltip',
      interactive: false
    }).setLatLng(center);
    desaLabels.push({ record: d, tooltip: labelMarker });
  }

  function updateDesaLabels() {
    for (const item of desaLabels) {
      const d = item.record;
      let html = esc(d.displayName);
      if (currentMode === 'kepadatan') {
        html += `<span class="desa-label-sub">${esc(d.pop !== null ? `${fmtNum(d.pop)} jiwa` : 'No data')}</span>`;
      }
      item.tooltip.setContent(html);
      if (currentMode === 'admin' || currentMode === 'kepadatan') {
        if (!map.hasLayer(item.tooltip)) item.tooltip.addTo(map);
      } else {
        if (map.hasLayer(item.tooltip)) map.removeLayer(item.tooltip);
      }
    }
  }

  const kalioriRefLayer = L.geoJSON(getData('json_DesaKalioriKEL_DESA_PL_1'), {
    pane: 'paneDesa',
    style: { color: '#be185d', weight: 1, opacity: 0.25, fill: false },
    interactive: false
  });

  // Bangunan & Lahan
  const sawahLayer = L.geoJSON(getData('json_polygonsawah_3'), {
    pane: 'paneLanduse',
    style: { color: '#65a30d', weight: 1.2, fillColor: '#d9f99d', fillOpacity: 0.55 },
    onEachFeature: (feature, layer) => {
      const areaHa = geomAreaKm2(feature.geometry) * 100;
      layer.bindPopup(buildPopupHtml('Lahan Pertanian', `Area Sawah #${feature.properties.id || '-'}`, [{ label: 'Luas Estimasi', value: `${fmtNum(areaHa, 2)} ha` }]));
    }
  });

  const makamPolyLayer = L.geoJSON(getData('json_polygonmakam_4'), {
    pane: 'paneLanduse',
    style: { color: '#9333ea', weight: 1.3, fillColor: '#e9d5ff', fillOpacity: 0.62 },
    onEachFeature: (feature, layer) => {
      const areaM2 = geomAreaKm2(feature.geometry) * 10000;
      layer.bindPopup(buildPopupHtml('Makam (Poligon)', titleCase(feature.properties['nama makam'] || `Makam #${feature.properties.id || '-'}`), [{ label: 'Luas Estimasi', value: `${fmtNum(areaM2, 0)} m²` }]));
    }
  });

  const rwLayer = L.geoJSON(getData('json_BatasWilayahRW_5'), {
    pane: 'paneLanduse',
    style: { color: '#db2777', weight: 1.1, dashArray: '3 3', fillColor: '#fce7f3', fillOpacity: 0.14 },
    onEachFeature: (feature, layer) => {
      layer.bindPopup(
        buildPopupHtml('Batas Wilayah RW', feature.properties.nama || `RW #${feature.properties.id || '-'}`, [
          { label: 'Luas (atribut)', value: feature.properties.luas ? `${fmtNum(Number(feature.properties.luas))} m²` : '-' },
          { label: 'Panjang (atribut)', value: feature.properties.panjang ? `${fmtNum(Number(feature.properties.panjang))} m` : '-' }
        ])
      );
    }
  });

  const overtureBuildingsLayer = L.geoJSON(overtureBldgData, {
    pane: 'paneLanduse',
    style: { color: '#be185d', weight: 1, fillColor: '#f472b6', fillOpacity: 0.65 }
  });

  const pointBangunanLayer = L.geoJSON(pointBangunanData, {
    pane: 'panePoi',
    pointToLayer: (_feature, latlng) => L.marker(latlng, { icon: makePoiIcon(null, '#be185d', 'fa-building') }),
    onEachFeature: (feature, layer) => {
      const p = feature.properties || {};
      const addr = Array.isArray(p.addresses) && p.addresses[0] ? p.addresses[0].freeform : '';
      layer.bindPopup(
        buildPopupHtml('Titik Bangunan / Tempat', p['names.prim'] || 'Tanpa Nama', [
          { label: 'Kategori', value: p.basic_cate ? titleCase(String(p.basic_cate).replace(/_/g, ' ')) : '-' },
          { label: 'Alamat', value: addr },
          { label: 'Telepon', value: p.phones },
          { label: 'Email', value: p.emails },
          { label: 'Website', value: p.websites }
        ])
      );
    }
  });

  // pointmakam_17 (MultiPolygon aktual di file ekspor)
  const pointMakamPolyLayer = L.geoJSON(getData('json_pointmakam_17'), {
    pane: 'paneLanduse',
    style: { color: '#a21caf', weight: 1, dashArray: '2 2', fillColor: '#f5d0fe', fillOpacity: 0.35 },
    onEachFeature: (feature, layer) => {
      layer.bindPopup(buildPopupHtml('Area Makam (Tambahan)', `Fitur #${feature.properties.id || '-'}`, [{ label: 'Sumber', value: 'pointmakam_17.js (MultiPolygon)' }]));
    }
  });

  // Jalan & Sungai
  const roadLayerGroups = {};
  const allRoadsGroup = L.layerGroup();

  for (const meta of ROAD_LAYERS_META) {
    const lyr = L.geoJSON(getData(meta.varName), {
      pane: 'paneRoads',
      style: { color: meta.color, weight: meta.weight, dashArray: meta.dashArray || undefined, opacity: meta.opacity || 0.92 },
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        const nameVal = p[meta.nameProp] || (meta.id === 'overture_road' && p.class ? `Jalan (${titleCase(p.class)})` : meta.label);
        layer.bindPopup(
          buildPopupHtml(meta.label, titleCase(nameVal), [
            { label: 'Kelas', value: p.class ? titleCase(p.class) : meta.label },
            { label: 'Panjang (Geodesic)', value: `${fmtNum(geomLengthKm(feature.geometry), 2)} km` },
            { label: 'Panjang (Atribut)', value: meta.lenProp && p[meta.lenProp] ? `${fmtNum(Number(p[meta.lenProp]))} m` : '' }
          ])
        );
      }
    });
    roadLayerGroups[meta.id] = lyr;
    allRoadsGroup.addLayer(lyr);
  }

  const sungaiLayer = L.geoJSON(getData('json_sungai_16'), {
    pane: 'paneRivers',
    style: { color: '#38bdf8', weight: 3.2, opacity: 0.9 },
    onEachFeature: (feature, layer) => {
      const p = feature.properties || {};
      layer.bindPopup(
        buildPopupHtml('Jaringan Sungai', titleCase(p['nama sunga'] || `Sungai #${p.id || '-'}`), [
          { label: 'Panjang (Geodesic)', value: `${fmtNum(geomLengthKm(feature.geometry), 2)} km` },
          { label: 'Panjang (Atribut)', value: p.ls ? `${fmtNum(Number(p.ls))} m` : '' }
        ])
      );
    }
  });

  // POI Fasilitas
  const poiLayerGroups = {};
  const poiGroupFilters = { Layanan: true, Ibadah: true, Ekonomi: true, Permukiman: true, Jalan: true, Sungai: true, RW: true };

  for (const meta of POI_LAYERS_META) {
    const lyr = L.geoJSON(getData(meta.varName), {
      pane: 'panePoi',
      pointToLayer: (_feature, latlng) => L.marker(latlng, { icon: makePoiIcon(meta.marker, meta.color) }),
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        const nameKey = meta.nameKeys.find((k) => p[k] !== undefined && p[k] !== null && String(p[k]).trim() !== '');
        const title = nameKey ? titleCase(p[nameKey]) : meta.label;
        const rows = [];
        for (const [k, v] of Object.entries(p)) {
          if (k === 'id' || k === nameKey || v === null || v === undefined || String(v).trim() === '') continue;
          rows.push({
            label: titleCase(k.replace(/[._]/g, ' ')),
            value: typeof v === 'string' && k.toLowerCase() !== 'email' ? titleCase(v) : String(v)
          });
        }
        layer.bindPopup(buildPopupHtml(meta.label, title, rows));
      }
    });
    poiLayerGroups[meta.id] = { meta, layer: lyr };
  }

  /* =========================================================================
   * INDEKS PENCARIAN TERPADU
   * ========================================================================= */
  const searchIndex = [];

  for (const d of desaRecords) {
    if (!d.feature) continue;
    searchIndex.push({
      icon: 'fa-map-marked-alt',
      title: d.fullName,
      subtitle: `${d.kodeDesa} • ${fmtNum(d.areaKm2, 2)} km²`,
      searchText: `${d.fullName} ${d.displayName} ${d.kodeDesa}`.toLowerCase(),
      action: () => selectDesa(d.key, true)
    });
  }

  for (const meta of POI_LAYERS_META) {
    poiLayerGroups[meta.id].layer.eachLayer((layer) => {
      const p = (layer.feature && layer.feature.properties) || {};
      const nameKey = meta.nameKeys.find((k) => p[k]);
      const name = nameKey ? titleCase(p[nameKey]) : meta.label;
      const addr = p.Alamat || p.alamat || '';
      searchIndex.push({
        icon: 'fa-location-dot',
        title: name,
        subtitle: `${meta.label}${addr ? ' • ' + titleCase(addr) : ''}`,
        searchText: `${name} ${meta.label} ${addr} ${p.Jenis || p.jenis || ''}`.toLowerCase(),
        action: () => {
          setMode('fasilitas');
          poiGroupFilters[meta.group] = true;
          syncFacilitySublayers();
          const ll = layer.getLatLng();
          map.flyTo(ll, 16, { duration: 0.9 });
          showSearchPulse(ll);
          setTimeout(() => layer.openPopup(), 450);
        }
      });
    });
  }

  pointBangunanLayer.eachLayer((layer) => {
    const p = (layer.feature && layer.feature.properties) || {};
    const name = p['names.prim'];
    if (!name) return;
    const addr = Array.isArray(p.addresses) && p.addresses[0] ? p.addresses[0].freeform : '';
    searchIndex.push({
      icon: 'fa-building',
      title: name,
      subtitle: `Titik Bangunan${addr ? ' • ' + addr : ''}`,
      searchText: `${name} ${addr} ${p.basic_cate || ''}`.toLowerCase(),
      action: () => {
        setMode('bangunan');
        const ll = layer.getLatLng();
        map.flyTo(ll, 17, { duration: 0.9 });
        showSearchPulse(ll);
        setTimeout(() => layer.openPopup(), 450);
      }
    });
  });

  for (const meta of ROAD_LAYERS_META) {
    if (meta.id === 'overture_road') continue;
    roadLayerGroups[meta.id].eachLayer((layer) => {
      const p = (layer.feature && layer.feature.properties) || {};
      const name = p[meta.nameProp];
      if (!name) return;
      searchIndex.push({
        icon: 'fa-road',
        title: titleCase(name),
        subtitle: meta.label,
        searchText: `${name} ${meta.label}`.toLowerCase(),
        action: () => {
          setMode('fasilitas');
          poiGroupFilters.Jalan = true;
          syncFacilitySublayers();
          map.flyToBounds(layer.getBounds(), { padding: [70, 70], maxZoom: 16, duration: 0.9 });
          setTimeout(() => layer.openPopup(), 450);
        }
      });
    });
  }

  sungaiLayer.eachLayer((layer) => {
    const p = (layer.feature && layer.feature.properties) || {};
    const name = p['nama sunga'];
    if (!name) return;
    searchIndex.push({
      icon: 'fa-water',
      title: titleCase(name),
      subtitle: 'Jaringan Sungai',
      searchText: `${name} sungai`.toLowerCase(),
      action: () => {
        setMode('fasilitas');
        poiGroupFilters.Sungai = true;
        syncFacilitySublayers();
        map.flyToBounds(layer.getBounds(), { padding: [70, 70], maxZoom: 15, duration: 0.9 });
        setTimeout(() => layer.openPopup(), 450);
      }
    });
  });

  function showSearchPulse(latlng) {
    highlightGroup.clearLayers();
    highlightGroup.addLayer(
      L.circleMarker(latlng, { pane: 'paneHighlight', radius: 20, color: '#ec4899', weight: 3, fillColor: '#f472b6', fillOpacity: 0.25 })
    );
    setTimeout(() => highlightGroup.clearLayers(), 4200);
  }

  /* =========================================================================
   * MODE ANALISIS & KONTROL LAYER
   * ========================================================================= */
  function syncFacilitySublayers() {
    if (currentMode !== 'fasilitas') return;

    for (const entry of Object.values(poiLayerGroups)) {
      if (poiGroupFilters[entry.meta.group]) {
        if (!map.hasLayer(entry.layer)) entry.layer.addTo(map);
      } else {
        if (map.hasLayer(entry.layer)) map.removeLayer(entry.layer);
      }
    }
    const toggles = [
      ['Jalan', allRoadsGroup],
      ['Sungai', sungaiLayer],
      ['RW', rwLayer],
      ['Layanan', pointMakamPolyLayer]
    ];
    for (const [grp, lyr] of toggles) {
      if (poiGroupFilters[grp]) {
        if (!map.hasLayer(lyr)) lyr.addTo(map);
      } else {
        if (map.hasLayer(lyr)) map.removeLayer(lyr);
      }
    }

    document.querySelectorAll('[data-filter-group]').forEach((btn) => {
      btn.classList.toggle('is-on', !!poiGroupFilters[btn.getAttribute('data-filter-group')]);
    });
  }

  function clearOverlayLayers() {
    [
      kalioriRefLayer,
      sawahLayer,
      makamPolyLayer,
      rwLayer,
      overtureBuildingsLayer,
      pointBangunanLayer,
      pointMakamPolyLayer,
      allRoadsGroup,
      sungaiLayer
    ].forEach((l) => {
      if (map.hasLayer(l)) map.removeLayer(l);
    });
    for (const entry of Object.values(poiLayerGroups)) {
      if (map.hasLayer(entry.layer)) map.removeLayer(entry.layer);
    }
  }

  function setMode(mode) {
    currentMode = mode;
    clearOverlayLayers();

    if (!map.hasLayer(desaAdminGroup)) desaAdminGroup.addTo(map);
    for (const d of desaRecords) {
      if (desaLayerMap[d.key]) desaLayerMap[d.key].setStyle(styleDesaFeature(d, mode));
    }

    if (mode === 'admin' || mode === 'kepadatan') {
      kalioriRefLayer.addTo(map);
    } else if (mode === 'bangunan') {
      sawahLayer.addTo(map);
      makamPolyLayer.addTo(map);
      overtureBuildingsLayer.addTo(map);
      pointBangunanLayer.addTo(map);
    } else if (mode === 'fasilitas') {
      syncFacilitySublayers();
    }

    if (selectedDesaKey && desaLayerMap[selectedDesaKey]) highlightDesaBorder(selectedDesaKey);

    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-mode') === mode);
    });

    const filterPanel = document.getElementById('facility-filter-panel');
    if (filterPanel) filterPanel.style.display = mode === 'fasilitas' ? 'block' : 'none';

    updateDesaLabels();
    renderLegend(mode);
  }

  function highlightDesaBorder(desaKey) {
    highlightGroup.clearLayers();
    const d = desaRecords.find((x) => x.key === desaKey);
    if (!d || !d.feature) return;
    L.geoJSON(d.geojson, {
      pane: 'paneHighlight',
      style: { color: '#831843', weight: 4, fill: false, opacity: 0.95 },
      interactive: false
    }).addTo(highlightGroup);
  }

  function getFitPaddingLeft() {
    const sb = document.getElementById('sidebar');
    if (window.innerWidth >= 768 && sb && !sb.classList.contains('is-collapsed')) return 360;
    return 24;
  }

  function selectDesa(desaKey, openPopup = false) {
    selectedDesaKey = desaKey;
    const d = desaRecords.find((x) => x.key === desaKey);
    if (!d || !desaLayerMap[desaKey]) return;

    document.querySelectorAll('.desa-item').forEach((el) => {
      el.classList.toggle('is-selected', el.getAttribute('data-desa') === desaKey);
    });

    const lyr = desaLayerMap[desaKey];
    highlightDesaBorder(desaKey);
    map.flyToBounds(lyr.getBounds(), {
      paddingTopLeft: [getFitPaddingLeft(), 50],
      paddingBottomRight: [50, 50],
      maxZoom: 15,
      duration: 0.85
    });

    if (openPopup) {
      L.popup({ maxWidth: 295 })
        .setLatLng(lyr.getBounds().getCenter())
        .setContent(buildDesaPopup(d))
        .openOn(map);
    }

    if (window.innerWidth < 768) toggleSidebar(false);
  }

  function jumpToDesaFromNav(desaKey) {
    const section = document.getElementById('peta-kecamatan');
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setMode('admin');
    setTimeout(() => {
      map.invalidateSize();
      selectDesa(desaKey, true);
    }, 480);
  }

  function resetMap() {
    selectedDesaKey = null;
    highlightGroup.clearLayers();
    map.closePopup();
    document.querySelectorAll('.desa-item').forEach((el) => el.classList.remove('is-selected'));
    map.flyToBounds(fullBounds, {
      paddingTopLeft: [getFitPaddingLeft(), 36],
      paddingBottomRight: [36, 36],
      duration: 0.85
    });
    showToast('Peta dikembalikan ke batas Kecamatan Kalibagor');
  }

  /* =========================================================================
   * HYDRASI STATISTIK HERO & PANEL PETA
   * ========================================================================= */
  function hydrateStats() {
    // 4 Kartu Statistik Hero
    const heroLuas = document.getElementById('hero-stat-luas');
    const heroDesa = document.getElementById('hero-stat-desa');
    const heroPenduduk = document.getElementById('hero-stat-penduduk');
    const heroKepadatan = document.getElementById('hero-stat-kepadatan');

    if (heroLuas) heroLuas.textContent = CONFIG.heroStats.luasWilayah || `${fmtNum(kecAreaKm2, 2)} km²`;
    if (heroDesa) heroDesa.textContent = CONFIG.heroStats.jumlahDesa;
    if (heroPenduduk) heroPenduduk.textContent = CONFIG.heroStats.jumlahPenduduk || `${fmtNum(totalPopRecorded)} jiwa`;
    if (heroKepadatan) heroKepadatan.textContent = CONFIG.heroStats.kepadatan;

    // Statistik Otomatis GeoJSON di Panel Peta
    const codeBadge = document.getElementById('kode-wilayah-badge');
    if (codeBadge) codeBadge.textContent = kodeWilayahDisplay;

    const elLuas = document.getElementById('stat-luas');
    if (elLuas) elLuas.textContent = `${fmtNum(kecAreaKm2, 2)} km²`;

    const elJalan = document.getElementById('stat-jalan');
    const elJalanSub = document.getElementById('stat-jalan-sub');
    if (elJalan) elJalan.textContent = `${fmtNum(totalRoadKm, 1)} km`;
    if (elJalanSub) elJalanSub.textContent = `${fmtNum(totalRoadSegs)} segmen`;

    const elPoi = document.getElementById('stat-poi');
    const elPoiSub = document.getElementById('stat-poi-sub');
    if (elPoi) elPoi.textContent = fmtNum(totalPoiCount + totalBangunanCount);
    if (elPoiSub) elPoiSub.textContent = `${fmtNum(totalPoiCount)} POI • ${fmtNum(totalBangunanCount)} bgn`;

    const elPop = document.getElementById('stat-penduduk');
    const elPopSub = document.getElementById('stat-penduduk-sub');
    if (elPop) elPop.textContent = fmtNum(totalPopRecorded);
    if (elPopSub) elPopSub.textContent = `Tercatat ${desaWithPop}/${desaRecords.length} desa`;

    const elPt = document.getElementById('geom-point');
    const elLn = document.getElementById('geom-line');
    const elPy = document.getElementById('geom-polygon');
    if (elPt) elPt.textContent = fmtNum(geomCounts.POINT);
    if (elLn) elLn.textContent = fmtNum(geomCounts.LINE);
    if (elPy) elPy.textContent = fmtNum(geomCounts.POLYGON);
  }

  function renderDesaList() {
    const listEl = document.getElementById('desa-list');
    if (!listEl) return;
    listEl.innerHTML = desaRecords
      .map((d) => {
        const pal = CONFIG.desaColors[d.key] || { fill: '#fbcfe8', stroke: '#ec4899' };
        const popLabel = d.pop !== null ? `${fmtNum(d.pop)} jiwa` : 'Data pddk -';
        return `
          <button type="button" class="desa-item" data-desa="${esc(d.key)}">
            <div class="flex items-center gap-2 min-w-0">
              <span class="desa-swatch" style="background:${esc(pal.fill)};border-color:${esc(pal.stroke)}"></span>
              <div class="min-w-0">
                <div class="text-[12px] font-bold text-[#3b1d2e] truncate">${esc(d.displayName)}</div>
                <div class="text-[10px] text-[#946d82] truncate">${esc(d.kodeDesa)}</div>
              </div>
            </div>
            <div class="text-right shrink-0">
              <div class="text-[10.5px] font-bold text-[#9d174d]">${fmtNum(d.areaKm2, 2)} km²</div>
              <div class="text-[9.5px] text-[#6b4c5c]">${esc(popLabel)}</div>
            </div>
          </button>
        `;
      })
      .join('');

    listEl.querySelectorAll('.desa-item').forEach((btn) => {
      btn.addEventListener('click', () => selectDesa(btn.getAttribute('data-desa'), true));
    });
  }

  function renderLegend(mode) {
    const titleEl = document.getElementById('legend-title');
    const bodyEl = document.getElementById('legend-body');
    if (!bodyEl) return;

    const rows = [
      `<div class="legend-row"><span class="legend-key"><span class="legend-line" style="border-top-style:dashed;border-top-color:#be185d;"></span>Batas Kecamatan</span><span class="text-[9.5px] text-[#946d82]">${esc(kodeWilayahDisplay)}</span></div>`
    ];

    if (mode === 'admin') {
      if (titleEl) titleEl.textContent = 'Legenda • Batas Admin';
      for (const d of desaRecords) {
        const pal = CONFIG.desaColors[d.key] || { fill: '#fbcfe8', stroke: '#ec4899' };
        rows.push(
          `<div class="legend-row"><span class="legend-key"><span class="legend-box" style="background:${esc(pal.fill)};border-color:${esc(pal.stroke)}"></span>${esc(d.displayName)}</span><span class="text-[9.5px] text-[#6b4c5c] font-semibold">${fmtNum(d.areaKm2, 2)} km²</span></div>`
        );
      }
    } else if (mode === 'kepadatan') {
      if (titleEl) titleEl.textContent = 'Legenda • Jumlah Penduduk';
      for (const step of CONFIG.choroplethRamp) {
        rows.push(`<div class="legend-row"><span class="legend-key"><span class="legend-box" style="background:${esc(step.fill)};border-color:${esc(step.stroke)}"></span>${esc(step.label)}</span></div>`);
      }
    } else if (mode === 'bangunan') {
      if (titleEl) titleEl.textContent = 'Legenda • Bangunan & Lahan';
      rows.push(
        `<div class="legend-row"><span class="legend-key"><span class="legend-pin-preview" style="border-color:#be185d"><i class="fas fa-building text-[8.5px] text-[#be185d]"></i></span>Titik Bangunan</span><span class="text-[9.5px] font-semibold">${fmtNum(totalBangunanCount)}</span></div>`,
        `<div class="legend-row"><span class="legend-key"><span class="legend-box" style="background:#f472b6;border-color:#be185d"></span>Overture Buildings</span><span class="text-[9.5px] text-[#946d82]">${fmtNum(overtureBldgData.features.length)}</span></div>`,
        `<div class="legend-row"><span class="legend-key"><span class="legend-box" style="background:#d9f99d;border-color:#65a30d"></span>Area Sawah</span><span class="text-[9.5px] font-semibold">${fmtNum(getData('json_polygonsawah_3').features.length)}</span></div>`,
        `<div class="legend-row"><span class="legend-key"><span class="legend-box" style="background:#e9d5ff;border-color:#9333ea"></span>Area Makam</span><span class="text-[9.5px] font-semibold">${fmtNum(getData('json_polygonmakam_4').features.length)}</span></div>`
      );
    } else if (mode === 'fasilitas') {
      if (titleEl) titleEl.textContent = 'Legenda • Fasilitas & Jalan';
      rows.push(
        `<div class="legend-row"><span class="legend-key"><span class="legend-line" style="border-top-color:#be185d;"></span>Jalan Provinsi</span><span class="text-[9.5px]">${fmtNum(getData('json_JalanProvinsi_11').features.length)}</span></div>`,
        `<div class="legend-row"><span class="legend-key"><span class="legend-line" style="border-top-color:#ec4899;"></span>Jalan Desa/RW/RT</span><span class="text-[9.5px]">${fmtNum(getData('json_JalanDesa_13').features.length + getData('json_JalanRW_15').features.length + getData('json_JalanRT_14').features.length)}</span></div>`,
        `<div class="legend-row"><span class="legend-key"><span class="legend-line" style="border-top-color:#9d7a8c;border-top-width:2px;"></span>Jalan Overture</span><span class="text-[9.5px]">${fmtNum(getData('json_jalan_umumoverture_transportation_20261215_105559_34').features.length)}</span></div>`,
        `<div class="legend-row"><span class="legend-key"><span class="legend-line" style="border-top-color:#38bdf8;"></span>Sungai</span><span class="text-[9.5px]">${fmtNum(getData('json_sungai_16').features.length)}</span></div>`,
        `<div class="legend-row"><span class="legend-key"><span class="legend-box" style="background:#fce7f3;border-color:#db2777;border-style:dashed"></span>Batas RW</span><span class="text-[9.5px]">${fmtNum(getData('json_BatasWilayahRW_5').features.length)}</span></div>`
      );
      for (const meta of POI_LAYERS_META.slice(0, 6)) {
        rows.push(
          `<div class="legend-row"><span class="legend-key"><span class="legend-pin-preview" style="border-color:${esc(meta.color)}"><img src="markers/${encodeURIComponent(meta.marker)}" alt=""></span>${esc(meta.label)}</span><span class="text-[9.5px] font-semibold">${fmtNum(getData(meta.varName).features.length)}</span></div>`
        );
      }
      rows.push(`<div class="text-[9.5px] text-[#946d82] pt-0.5">+ 8 kategori POI lain tampil sesuai filter.</div>`);
    }

    bodyEl.innerHTML = rows.join('');
  }

  function renderInfoModalContent() {
    const bodyEl = document.getElementById('info-modal-body');
    if (!bodyEl) return;
    bodyEl.innerHTML = `
      <div class="space-y-4 text-[12.5px] leading-relaxed text-[#6b4c5c]">
        <div class="p-3.5 rounded-2xl bg-[#fdf2f8] border border-[#fbcfe8]">
          <div class="font-bold text-[#9d174d] text-[13px] mb-1">Tentang Data Spasial</div>
          <p>
            Peta interaktif ini memuat <strong>33 file layer GeoJSON</strong> aktif di folder <code>data/</code>
            hasil ekspor <code>qgis2web</code> untuk <strong>Kecamatan ${esc(CONFIG.namaKecamatan)}</strong> (${esc(kodeWilayahDisplay)}), ${esc(CONFIG.kabupaten)}, mencakup 4 desa detail: Wlahar Wetan, Kaliori, Suro, dan Srowot.
          </p>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
          <div class="p-3 rounded-xl bg-white border border-[#fbcfe8]">
            <div class="text-[10px] text-[#946d82] font-semibold">Luas GeoJSON</div>
            <div class="text-[15px] font-extrabold text-[#3b1d2e]">${fmtNum(kecAreaKm2, 2)} km²</div>
          </div>
          <div class="p-3 rounded-xl bg-white border border-[#fbcfe8]">
            <div class="text-[10px] text-[#946d82] font-semibold">Total Fitur</div>
            <div class="text-[15px] font-extrabold text-[#3b1d2e]">${fmtNum(geomCounts.POINT + geomCounts.LINE + geomCounts.POLYGON)} fitur</div>
          </div>
          <div class="p-3 rounded-xl bg-white border border-[#fbcfe8]">
            <div class="text-[10px] text-[#946d82] font-semibold">Jaringan Jalan</div>
            <div class="text-[15px] font-extrabold text-[#3b1d2e]">${fmtNum(totalRoadKm, 1)} km</div>
          </div>
          <div class="p-3 rounded-xl bg-white border border-[#fbcfe8]">
            <div class="text-[10px] text-[#946d82] font-semibold">Penduduk GeoJSON</div>
            <div class="text-[15px] font-extrabold text-[#3b1d2e]">${fmtNum(totalPopRecorded)} jiwa</div>
          </div>
        </div>
        <div class="p-3 rounded-xl bg-[#fff9fb] border border-[#fbcfe8] text-[11.5px]">
          <div class="font-bold text-[#9d174d] mb-1">Catatan Layer</div>
          <ul class="list-disc pl-4 space-y-1">
            <li>Layer aktif mencakup 4 desa detail: <strong>Wlahar Wetan, Kaliori, Suro, dan Srowot</strong> (seluruhnya memiliki data <code>jml_pddk</code>).</li>
            <li><code>JalanKabupaten_12.js</code> &amp; <code>overture_buildings_20261215_105549_32.js</code> berisi 0 fitur pada data ekspor saat ini.</li>
            <li><code>pointmakam_17.js</code> bertipe geometri <em>MultiPolygon</em> dan dirender aman sebagai poligon area makam tambahan.</li>
            <li>Angka 4 kartu statistik Hero dapat diubah dengan mudah pada blok <code>CONFIG.heroStats</code> di <code>custom_code/custom.js</code>.</li>
          </ul>
        </div>
      </div>
    `;
  }

  /* =========================================================================
   * ZOOM & SCALE PILL
   * ========================================================================= */
  function updateZoomPill() {
    const pill = document.getElementById('zoom-scale-pill');
    if (!pill) return;
    const z = map.getZoom();
    const lat = map.getCenter().lat || -7.49;
    const metersPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, z);
    const scaleDenom = Math.round((metersPerPx * 96) / 0.0254);
    const rounded = scaleDenom >= 1000 ? Math.round(scaleDenom / 100) * 100 : scaleDenom;
    pill.textContent = `z${z} • 1 : ${fmtNum(rounded)}`;
  }
  map.on('zoomend moveend', updateZoomPill);

  /* =========================================================================
   * EVENT LISTENER PORTAL & PETA
   * ========================================================================= */
  // Navbar sticky shadow & back-to-top visibility
  const navbar = document.getElementById('site-navbar');
  const backToTop = document.getElementById('btn-back-to-top');
  const onScroll = () => {
    const y = window.scrollY || window.pageYOffset || 0;
    if (navbar) navbar.classList.toggle('is-scrolled', y > 24);
    if (backToTop) backToTop.classList.toggle('show', y > 380);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  if (backToTop) {
    backToTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  // Dropdown Peta Desa di Navbar
  const btnNavDesa = document.getElementById('btn-nav-desa');
  const navDesaMenu = document.getElementById('nav-desa-dropdown');
  if (btnNavDesa && navDesaMenu) {
    btnNavDesa.addEventListener('click', (e) => {
      e.stopPropagation();
      navDesaMenu.classList.toggle('open');
    });
  }
  document.querySelectorAll('[data-nav-desa]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-nav-desa');
      if (navDesaMenu) navDesaMenu.classList.remove('open');
      const mobileMenu = document.getElementById('mobile-nav-menu');
      if (mobileMenu) mobileMenu.classList.add('hidden');
      jumpToDesaFromNav(key);
    });
  });

  // Mobile hamburger menu
  const btnMobileNav = document.getElementById('btn-mobile-nav');
  const mobileNavMenu = document.getElementById('mobile-nav-menu');
  if (btnMobileNav && mobileNavMenu) {
    btnMobileNav.addEventListener('click', () => mobileNavMenu.classList.toggle('hidden'));
    mobileNavMenu.querySelectorAll('a').forEach((a) => {
      a.addEventListener('click', () => mobileNavMenu.classList.add('hidden'));
    });
  }

  // Sidebar collapse inside map
  const sidebarEl = document.getElementById('sidebar');
  const openSidebarBtn = document.getElementById('btn-open-sidebar');
  const closeSidebarBtn = document.getElementById('btn-close-sidebar');
  function toggleSidebar(open) {
    if (!sidebarEl || !openSidebarBtn) return;
    sidebarEl.classList.toggle('is-collapsed', !open);
    openSidebarBtn.classList.toggle('is-hidden', open);
  }
  if (closeSidebarBtn) closeSidebarBtn.addEventListener('click', () => toggleSidebar(false));
  if (openSidebarBtn) openSidebarBtn.addEventListener('click', () => toggleSidebar(true));

  // Mode buttons
  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.getAttribute('data-mode')));
  });

  // Facility filter chips
  document.querySelectorAll('[data-filter-group]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const grp = btn.getAttribute('data-filter-group');
      poiGroupFilters[grp] = !poiGroupFilters[grp];
      syncFacilitySublayers();
    });
  });

  // Reset Peta
  const resetBtn = document.getElementById('btn-reset-map');
  if (resetBtn) resetBtn.addEventListener('click', resetMap);

  // Search box
  const searchInput = document.getElementById('search-input');
  const searchClear = document.getElementById('search-clear');
  const searchResults = document.getElementById('search-results');

  function runSearch(query) {
    const q = (query || '').trim().toLowerCase();
    if (searchClear) searchClear.classList.toggle('visible', q.length > 0);
    if (!searchResults) return;
    if (!q) {
      searchResults.classList.remove('open');
      searchResults.innerHTML = '';
      return;
    }
    const matches = searchIndex.filter((item) => item.searchText.includes(q)).slice(0, 12);
    if (!matches.length) {
      searchResults.innerHTML = '<div class="search-empty">Tidak ditemukan hasil untuk kata kunci tersebut.</div>';
      searchResults.classList.add('open');
      return;
    }
    searchResults.innerHTML = matches
      .map(
        (m, idx) => `
          <button type="button" class="search-item" data-sidx="${idx}">
            <span class="search-item-icon"><i class="fas ${esc(m.icon)}"></i></span>
            <span class="min-w-0 flex-1">
              <span class="block text-[11.5px] font-bold text-[#3b1d2e] truncate">${esc(m.title)}</span>
              <span class="block text-[10px] text-[#946d82] truncate">${esc(m.subtitle)}</span>
            </span>
          </button>
        `
      )
      .join('');
    searchResults.classList.add('open');
    searchResults.querySelectorAll('.search-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-sidx'), 10);
        if (matches[idx]) {
          matches[idx].action();
          searchResults.classList.remove('open');
        }
      });
    });
  }

  if (searchInput) {
    let debounceTimer = null;
    searchInput.addEventListener('input', (e) => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => runSearch(e.target.value), 120);
    });
    searchInput.addEventListener('focus', () => {
      if (searchInput.value.trim()) runSearch(searchInput.value);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        searchResults.classList.remove('open');
        searchInput.blur();
      }
    });
  }
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      runSearch('');
      searchInput.focus();
    });
  }

  // Click outside closes popovers/dropdowns
  document.addEventListener('click', (e) => {
    if (searchResults && !e.target.closest('.search-wrap')) searchResults.classList.remove('open');
    const bmPopover = document.getElementById('basemap-popover');
    if (bmPopover && !e.target.closest('.basemap-wrap')) bmPopover.classList.remove('open');
    if (navDesaMenu && !e.target.closest('.nav-dropdown-wrap')) navDesaMenu.classList.remove('open');
  });

  // Basemap switcher
  const btnBasemap = document.getElementById('btn-basemap');
  const bmPopover = document.getElementById('basemap-popover');
  if (btnBasemap && bmPopover) {
    btnBasemap.addEventListener('click', (e) => {
      e.stopPropagation();
      bmPopover.classList.toggle('open');
    });
  }
  document.querySelectorAll('[data-basemap]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-basemap');
      if (!basemaps[key] || key === activeBasemapKey) {
        if (bmPopover) bmPopover.classList.remove('open');
        return;
      }
      map.removeLayer(basemaps[activeBasemapKey]);
      activeBasemapKey = key;
      basemaps[activeBasemapKey].addTo(map);
      document.querySelectorAll('[data-basemap]').forEach((el) => {
        el.classList.toggle('is-active', el.getAttribute('data-basemap') === key);
      });
      if (bmPopover) bmPopover.classList.remove('open');
    });
  });

  // Info modal
  const infoModal = document.getElementById('info-modal');
  const btnInfo = document.getElementById('btn-info');
  const btnCloseInfo = document.getElementById('btn-close-info');
  if (btnInfo && infoModal) {
    btnInfo.addEventListener('click', () => {
      renderInfoModalContent();
      infoModal.classList.add('open');
    });
  }
  if (btnCloseInfo && infoModal) btnCloseInfo.addEventListener('click', () => infoModal.classList.remove('open'));
  if (infoModal) infoModal.addEventListener('click', (e) => { if (e.target === infoModal) infoModal.classList.remove('open'); });

  // Gallery "Learn More" modal
  const galleryModal = document.getElementById('gallery-modal');
  const btnGalleryMore = document.getElementById('btn-gallery-learn-more');
  const btnCloseGallery = document.getElementById('btn-close-gallery');
  const btnGalleryLocate = document.getElementById('btn-gallery-goto-kaliori');
  if (btnGalleryMore && galleryModal) btnGalleryMore.addEventListener('click', () => galleryModal.classList.add('open'));
  if (btnCloseGallery && galleryModal) btnCloseGallery.addEventListener('click', () => galleryModal.classList.remove('open'));
  if (galleryModal) galleryModal.addEventListener('click', (e) => { if (e.target === galleryModal) galleryModal.classList.remove('open'); });
  if (btnGalleryLocate) {
    btnGalleryLocate.addEventListener('click', () => {
      if (galleryModal) galleryModal.classList.remove('open');
      jumpToDesaFromNav('Kaliori');
    });
  }

  // Fullscreen map container
  const btnFullscreen = document.getElementById('btn-fullscreen');
  if (btnFullscreen && mapShell) {
    btnFullscreen.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        mapShell.requestFullscreen().catch(() => showToast('Mode layar penuh tidak didukung browser ini.'));
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });
    document.addEventListener('fullscreenchange', () => {
      const icon = btnFullscreen.querySelector('i');
      if (icon) icon.className = document.fullscreenElement ? 'fas fa-compress' : 'fas fa-expand';
      if (document.fullscreenElement) map.scrollWheelZoom.enable();
      setTimeout(() => map.invalidateSize(), 200);
    });
  }

  // Locate Me
  const btnLocate = document.getElementById('btn-locate');
  let userLocationMarker = null;
  let userLocationCircle = null;
  if (btnLocate) {
    btnLocate.addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('Geolokasi tidak didukung oleh browser ini.');
        return;
      }
      btnLocate.classList.add('is-active');
      showToast('Mencari lokasi Anda...');
      map.locate({ setView: true, maxZoom: 16, enableHighAccuracy: true });
    });
  }
  map.on('locationfound', (e) => {
    if (btnLocate) btnLocate.classList.remove('is-active');
    if (userLocationMarker) map.removeLayer(userLocationMarker);
    if (userLocationCircle) map.removeLayer(userLocationCircle);
    userLocationCircle = L.circle(e.latlng, { radius: Math.min(e.accuracy, 500), color: '#ec4899', weight: 1.5, fillColor: '#f472b6', fillOpacity: 0.16 }).addTo(map);
    userLocationMarker = L.marker(e.latlng, {
      icon: L.divIcon({ className: '', html: '<div class="locate-pulse"></div>', iconSize: [16, 16], iconAnchor: [8, 8] })
    })
      .addTo(map)
      .bindPopup(buildPopupHtml('Lokasi Anda', 'Posisi Saat Ini', [{ label: 'Akurasi', value: `±${fmtNum(Math.round(e.accuracy))} m` }]));
    showToast('Lokasi ditemukan!');
  });
  map.on('locationerror', () => {
    if (btnLocate) btnLocate.classList.remove('is-active');
    showToast('Izin lokasi ditolak atau tidak tersedia.');
  });

  // Zoom +/-
  const btnZoomIn = document.getElementById('btn-zoom-in');
  const btnZoomOut = document.getElementById('btn-zoom-out');
  if (btnZoomIn) btnZoomIn.addEventListener('click', () => map.zoomIn());
  if (btnZoomOut) btnZoomOut.addEventListener('click', () => map.zoomOut());

  // Legend collapse toggle
  const legendCard = document.getElementById('legend-card');
  const legendHeader = document.getElementById('legend-header');
  if (legendCard && legendHeader) {
    legendHeader.addEventListener('click', () => {
      legendCard.classList.toggle('is-collapsed');
      const chev = document.getElementById('legend-chevron');
      if (chev) {
        chev.className = legendCard.classList.contains('is-collapsed')
          ? 'fas fa-chevron-up text-[10px] text-[#9d174d]'
          : 'fas fa-chevron-down text-[10px] text-[#9d174d]';
      }
    });
  }

  // Scroll Reveal Animations (IntersectionObserver)
  const revealEls = document.querySelectorAll('.reveal');
  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add('is-visible'));
  }

  /* =========================================================================
   * BOOTSTRAP AWAL
   * ========================================================================= */
  hydrateStats();
  renderDesaList();
  setMode(CONFIG.defaultMode);

  if (window.innerWidth < 768 && legendCard) {
    legendCard.classList.add('is-collapsed');
    const chev = document.getElementById('legend-chevron');
    if (chev) chev.className = 'fas fa-chevron-up text-[10px] text-[#9d174d]';
  }

  map.fitBounds(fullBounds, {
    paddingTopLeft: [getFitPaddingLeft(), 36],
    paddingBottomRight: [36, 36]
  });
  updateZoomPill();

  window.addEventListener('resize', () => map.invalidateSize());
})();
