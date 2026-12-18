// Flujo del encargado en la tablet: link de un solo uso, tomas en video en vivo, código en voz alta,
// temporizador y opción de cancelar si entra un cliente. No permite subir archivos de la galería.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, createContext, useContext } from 'react';
import { useParams } from 'react-router-dom';
import { Camera, Circle, Square, Send, CheckCircle2, AlertTriangle, Timer, UserRound, Loader2, Plus, Trash2, Video, X, RotateCcw, ArrowRight, ListChecks } from 'lucide-react';
import { api } from '../lib/api.js';

function elegirMime() {
  const opciones = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'];
  return opciones.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}

// El control de stock usa otro color (azul petróleo) y otra etiqueta para no confundirlo con la auditoría.
const ESTILO_STOCK = { '--color-marca': '#0E7490', '--color-marca-bg': '#E3F4F7' };
const EsStock = createContext(false);

function Pantalla({ children }) {
  const stock = useContext(EsStock);
  return (
    <div className="min-h-screen bg-app flex flex-col" style={stock ? ESTILO_STOCK : undefined}>
      <header className={`border-b px-5 py-3 flex items-center gap-2.5 ${stock ? 'bg-marca border-marca' : 'bg-white border-borde'}`}>
        <div className="w-9 h-9 rounded-xl border border-borde bg-white p-1"><img src={`${import.meta.env.BASE_URL}isologo.svg`} alt="" className="w-full h-full" /></div>
        <span className={`text-lg font-bold ${stock ? 'text-white' : 'text-tx'}`}>CARESTINO</span>
        {stock
          ? <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-white text-marca">Control de stock</span>
          : <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-marca-bg text-marca">Auditoría</span>}
      </header>
      <main className="flex-1 w-full max-w-3xl mx-auto p-5">{children}</main>
    </div>
  );
}

function BotonGrande({ variante = 'primario', icon: Icon, children, ...p }) {
  const v = variante === 'primario' ? 'bg-marca text-white' : variante === 'peligro' ? 'bg-white border border-borde text-mal' : 'bg-white border border-borde text-tx';
  return (
    <button className={`w-full inline-flex items-center justify-center gap-2 rounded-2xl px-5 py-4 text-base font-bold disabled:opacity-50 ${v}`} {...p}>
      {Icon && <Icon className="w-5 h-5" />}{children}
    </button>
  );
}

function useCuentaRegresiva(limite) {
  const [resto, setResto] = useState(null);
  useEffect(() => {
    if (!limite) return;
    const t = () => setResto(Math.max(0, Math.round((new Date(limite) - Date.now()) / 1000)));
    t();
    const id = setInterval(t, 1000);
    return () => clearInterval(id);
  }, [limite]);
  return resto;
}

function Reloj({ segundos }) {
  if (segundos == null) return null;
  const m = Math.floor(segundos / 60);
  const s = String(segundos % 60).padStart(2, '0');
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-bold tabular-nums ${segundos < 120 ? 'bg-mal-bg text-mal' : 'bg-sec text-tx'}`}>
      <Timer className="w-4 h-4" />{m}:{s}
    </span>
  );
}

/* ---------------- Grabadora de una toma ---------------- */
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;
// Se pueden grabar varios videos por toma (hasta MAX_CLIPS), sin duración mínima. Todos se envían juntos.
const MAX_CLIPS = 6;

// Caja del video: respeta la orientación real (vertical u horizontal) y muestra el cuadro completo, sin recortes.
function estiloCaja(aspecto) {
  if (aspecto && aspecto < 1) return { height: '62vh' };
  return { aspectRatio: aspecto || 16 / 9, maxHeight: '62vh' };
}

const Grabadora = forwardRef(function Grabadora({ onListo, simulada, maxSeg = 120 }, ref) {
  const video = useRef(null);
  const stream = useRef(null);
  const rec = useRef(null);
  const partes = useRef([]);
  const inicio = useRef(0);
  const [estado, setEstado] = useState('preparando'); // preparando | lista | grabando | revisar | sin_camara
  const [seg, setSeg] = useState(0);
  const [clips, setClips] = useState([]); // [{ blob, url, segundos, mime }]
  const [viendo, setViendo] = useState(null); // índice del clip que se está mirando
  const [aspecto, setAspecto] = useState(null); // cámara en vivo
  const [aspectoClip, setAspectoClip] = useState(null); // video grabado
  const [aviso, setAviso] = useState(null);
  const mime = useRef(elegirMime());
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const alParar = useRef(null); // resolver de entregar() mientras se corta una grabación

  // Al terminarse el tiempo, la página pide lo grabado (cortando la grabación en curso) para enviarlo igual.
  useImperativeHandle(ref, () => ({
    entregar: () => new Promise((ok) => {
      if (rec.current && rec.current.state === 'recording') {
        alParar.current = ok;
        rec.current.stop();
      } else ok(clipsRef.current);
    }),
  }));

  const abrirCamara = useCallback(async () => {
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      if (video.current) { video.current.srcObject = stream.current; video.current.muted = true; await video.current.play().catch(() => {}); }
      setEstado('lista');
    } catch {
      setEstado(simulada ? 'lista' : 'sin_camara');
    }
  }, [simulada]);

  useEffect(() => {
    abrirCamara();
    return () => {
      stream.current?.getTracks().forEach((t) => t.stop());
      clipsRef.current.forEach((c) => c.url && URL.revokeObjectURL(c.url));
    };
  }, [abrirCamara]);

  // Orientación real de la cámara: cambia si se gira el celular o la tablet.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const medir = () => v.videoWidth && v.videoHeight && setAspecto(v.videoWidth / v.videoHeight);
    v.addEventListener('loadedmetadata', medir);
    v.addEventListener('resize', medir);
    return () => { v.removeEventListener('loadedmetadata', medir); v.removeEventListener('resize', medir); };
  }, []);

  useEffect(() => {
    if (estado !== 'grabando') return;
    const id = setInterval(() => setSeg(Math.floor((Date.now() - inicio.current) / 1000)), 250);
    return () => clearInterval(id);
  }, [estado]);

  // Cada video dura como máximo maxSeg: al llegar, la grabación se corta sola y queda guardado.
  useEffect(() => {
    if (estado === 'grabando' && seg >= maxSeg) {
      setAviso(`Cada video puede durar hasta ${mmss(maxSeg)}. Si te faltó mostrar algo, grabá otro video.`);
      detener();
    }
  }, [estado, seg, maxSeg]); // eslint-disable-line react-hooks/exhaustive-deps

  function volverACamara() {
    setViendo(null);
    setEstado('lista');
    if (video.current && stream.current) video.current.play().catch(() => {});
  }

  function empezar() {
    setAviso(null);
    partes.current = [];
    inicio.current = Date.now();
    setSeg(0);
    if (stream.current) {
      const r = new MediaRecorder(stream.current, { mimeType: mime.current || undefined, videoBitsPerSecond: 1_500_000 });
      r.ondataavailable = (e) => e.data.size && partes.current.push(e.data);
      r.onstop = () => {
        const tipo = r.mimeType || mime.current || 'video/webm';
        const blob = new Blob(partes.current, { type: tipo });
        if (!blob.size) { setAviso('El video quedó vacío. Volvé a grabarlo.'); volverACamara(); return; }
        const clip = { blob, url: URL.createObjectURL(blob), segundos: Math.max(1, Math.round((Date.now() - inicio.current) / 1000)), mime: tipo };
        setViendo(clipsRef.current.length);
        clipsRef.current = [...clipsRef.current, clip];
        setClips(clipsRef.current);
        if (alParar.current) { alParar.current(clipsRef.current); alParar.current = null; }
        setAspectoClip(null);
        setEstado('revisar');
      };
      r.start(1000);
      rec.current = r;
    }
    setEstado('grabando');
  }

  function detener() {
    // Con cámara real: frena la grabación (si ya se estaba frenando, no hace nada).
    if (rec.current) { if (rec.current.state !== 'inactive') rec.current.stop(); return; }
    // Demo sin cámara: clip simulado.
    setViendo(clipsRef.current.length);
    setClips((cs) => [...cs, { blob: new Blob([]), url: null, segundos: Math.max(1, seg), mime: 'video/webm' }]);
    setEstado('revisar');
  }

  function borrar(i) {
    setClips((cs) => {
      if (cs[i]?.url) URL.revokeObjectURL(cs[i].url);
      return cs.filter((_, j) => j !== i);
    });
    volverACamara();
  }

  function mirar(i) {
    setViendo(i);
    setAspectoClip(null);
    setEstado('revisar');
  }

  if (estado === 'sin_camara') {
    return (
      <div className="rounded-2xl border border-mal/30 bg-mal-bg p-5 text-sm text-tx">
        <AlertTriangle className="w-5 h-5 text-mal mb-2" />
        No se pudo usar la cámara. Revisá que la tablet le haya dado permiso de cámara y micrófono al navegador y volvé a intentar.
        <div className="mt-3"><BotonGrande variante="secundario" icon={Camera} onClick={abrirCamara}>Reintentar</BotonGrande></div>
      </div>
    );
  }

  const clip = estado === 'revisar' && viendo != null ? clips[viendo] : null;
  const lleno = clips.length >= MAX_CLIPS;
  const total = clips.reduce((s, c) => s + c.segundos, 0);

  return (
    <div className="space-y-3">
      <div className="relative mx-auto w-full rounded-2xl overflow-hidden bg-tx flex items-center justify-center" style={estiloCaja(clip ? aspectoClip : aspecto)}>
        {/* La cámara queda siempre montada (oculta al mirar un video) para no perder la imagen al volver. */}
        <video ref={video} playsInline muted className={`w-full h-full object-contain ${clip ? 'hidden' : ''}`} />
        {clip?.url && (
          <video key={clip.url} src={clip.url} controls playsInline className="w-full h-full object-contain"
            onLoadedMetadata={(e) => e.currentTarget.videoWidth && setAspectoClip(e.currentTarget.videoWidth / e.currentTarget.videoHeight)} />
        )}
        {simulada && !stream.current && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-white/70 text-sm gap-2"><Camera className="w-8 h-8" />{clip ? `Video ${viendo + 1} (demo)` : 'Cámara simulada (demo)'}</div>
        )}
        {estado === 'grabando' && (
          <>
            <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 bg-mal text-white rounded-lg px-2.5 py-1 text-sm font-bold tabular-nums">
              <Circle className="w-3 h-3 fill-white pulso" />{mmss(seg)} <span className="font-medium opacity-80">/ {mmss(maxSeg)}</span>
            </div>
            {maxSeg - seg <= 15 && (
              <div className="absolute top-3 right-3 bg-tx/75 text-white rounded-lg px-2.5 py-1 text-xs font-bold tabular-nums">Se corta en {Math.max(0, maxSeg - seg)}s</div>
            )}
          </>
        )}
        {clip && <div className="absolute top-3 left-3 bg-tx/70 text-white rounded-lg px-2.5 py-1 text-xs font-bold">Video {viendo + 1} · {clip.segundos}s</div>}
        {estado === 'preparando' && <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="w-8 h-8 text-white girar" /></div>}
      </div>

      {aviso && <div className="rounded-xl bg-medio-bg border border-medio/30 px-3 py-2 text-sm text-tx2">{aviso}</div>}

      {clips.length > 0 && estado !== 'grabando' && (
        <div className="flex flex-wrap gap-2">
          {clips.map((c, i) => (
            <span key={c.url || i} className={`inline-flex items-center rounded-xl border text-sm ${viendo === i && clip ? 'border-marca bg-marca-bg text-marca' : 'border-borde bg-white text-tx'}`}>
              <button className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 font-semibold" onClick={() => mirar(i)}><Video className="w-4 h-4" />Video {i + 1} · {c.segundos}s</button>
              <button className="px-2 py-1.5 text-muted hover:text-mal" aria-label={`Borrar video ${i + 1}`} onClick={() => borrar(i)}><X className="w-4 h-4" /></button>
            </span>
          ))}
        </div>
      )}

      {estado === 'lista' && (
        <BotonGrande variante={clips.length ? 'secundario' : 'primario'} icon={clips.length ? Plus : Circle} disabled={lleno} onClick={empezar}>
          {lleno ? `Máximo ${MAX_CLIPS} videos` : clips.length ? 'Grabar otro video' : 'Grabar'}
        </BotonGrande>
      )}
      {estado === 'grabando' && <BotonGrande icon={Square} onClick={detener}>Terminar video</BotonGrande>}
      {estado === 'revisar' && (
        <div className="grid grid-cols-2 gap-3">
          <BotonGrande variante="secundario" icon={Trash2} onClick={() => borrar(viendo)}>Borrar este video</BotonGrande>
          <BotonGrande variante="secundario" icon={lleno ? Camera : Plus} onClick={volverACamara}>{lleno ? 'Volver a la cámara' : 'Grabar otro video'}</BotonGrande>
        </div>
      )}
      {clips.length > 0 && ['lista', 'revisar'].includes(estado) && (
        <BotonGrande icon={Send} onClick={() => onListo(clips)}>
          Enviar toma ({clips.length} {clips.length === 1 ? 'video' : 'videos'} · {total}s)
        </BotonGrande>
      )}
    </div>
  );
});

/* ---------------- Fotos (control de stock) ---------------- */

// Cámara trasera en vivo para sacar fotos (no se pueden subir de la galería). Se envían todas juntas.
const MAX_FOTOS = 6;
const Fotografa = forwardRef(function Fotografa({ onListo, simulada }, ref) {
  const video = useRef(null);
  const stream = useRef(null);
  const [estado, setEstado] = useState('preparando'); // preparando | lista | sin_camara
  const [fotos, setFotos] = useState([]); // [{ blob, url, mime }]
  const [viendo, setViendo] = useState(null);
  const [aspecto, setAspecto] = useState(null);
  const fotosRef = useRef(fotos);
  fotosRef.current = fotos;

  useImperativeHandle(ref, () => ({ entregar: async () => fotosRef.current }));

  const abrirCamara = useCallback(async () => {
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (video.current) { video.current.srcObject = stream.current; await video.current.play().catch(() => {}); }
      setEstado('lista');
    } catch {
      setEstado(simulada ? 'lista' : 'sin_camara');
    }
  }, [simulada]);

  useEffect(() => {
    abrirCamara();
    return () => {
      stream.current?.getTracks().forEach((t) => t.stop());
      fotosRef.current.forEach((f) => URL.revokeObjectURL(f.url));
    };
  }, [abrirCamara]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const medir = () => v.videoWidth && v.videoHeight && setAspecto(v.videoWidth / v.videoHeight);
    v.addEventListener('loadedmetadata', medir);
    v.addEventListener('resize', medir);
    return () => { v.removeEventListener('loadedmetadata', medir); v.removeEventListener('resize', medir); };
  }, []);

  function sacar() {
    const v = video.current;
    const w = v?.videoWidth || 1280;
    const h = v?.videoHeight || 720;
    const escala = Math.min(1, 1920 / Math.max(w, h));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(w * escala);
    lienzo.height = Math.round(h * escala);
    const c = lienzo.getContext('2d');
    if (v?.videoWidth) c.drawImage(v, 0, 0, lienzo.width, lienzo.height);
    else { c.fillStyle = '#4A4F57'; c.fillRect(0, 0, lienzo.width, lienzo.height); c.fillStyle = '#FFFFFF'; c.font = '48px sans-serif'; c.fillText(`Foto ${fotosRef.current.length + 1} (demo)`, 60, 120); }
    lienzo.toBlob((blob) => {
      if (!blob) return;
      setFotos((fs) => [...fs, { blob, url: URL.createObjectURL(blob), mime: 'image/jpeg', segundos: 0 }]);
      setViendo(null);
    }, 'image/jpeg', 0.9);
  }

  function borrar(i) {
    setFotos((fs) => { URL.revokeObjectURL(fs[i].url); return fs.filter((_, j) => j !== i); });
    setViendo(null);
  }

  if (estado === 'sin_camara') {
    return (
      <div className="rounded-2xl border border-mal/30 bg-mal-bg p-5 text-sm text-tx">
        <AlertTriangle className="w-5 h-5 text-mal mb-2" />
        No se pudo usar la cámara. Revisá que la tablet le haya dado permiso de cámara al navegador y volvé a intentar.
        <div className="mt-3"><BotonGrande variante="secundario" icon={Camera} onClick={abrirCamara}>Reintentar</BotonGrande></div>
      </div>
    );
  }

  const foto = viendo != null ? fotos[viendo] : null;
  const lleno = fotos.length >= MAX_FOTOS;
  return (
    <div className="space-y-3">
      <div className="relative mx-auto w-full rounded-2xl overflow-hidden bg-tx flex items-center justify-center" style={estiloCaja(aspecto)}>
        <video ref={video} playsInline muted className={`w-full h-full object-contain ${foto ? 'hidden' : ''}`} />
        {foto && <img src={foto.url} alt={`Foto ${viendo + 1}`} className="w-full h-full object-contain" />}
        {foto && <div className="absolute top-3 left-3 bg-tx/70 text-white rounded-lg px-2.5 py-1 text-xs font-bold">Foto {viendo + 1}</div>}
        {simulada && !stream.current && !foto && <div className="absolute inset-0 flex flex-col items-center justify-center text-white/70 text-sm gap-2"><Camera className="w-8 h-8" />Cámara simulada (demo)</div>}
        {estado === 'preparando' && <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="w-8 h-8 text-white girar" /></div>}
      </div>
      {fotos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {fotos.map((f, i) => (
            <span key={f.url} className={`inline-flex items-center rounded-xl border overflow-hidden ${viendo === i ? 'border-marca' : 'border-borde'}`}>
              <button className="flex items-center gap-1.5 pr-2 text-sm font-semibold text-tx" onClick={() => setViendo(viendo === i ? null : i)}>
                <img src={f.url} alt="" className="w-12 h-9 object-cover" />Foto {i + 1}
              </button>
              <button className="px-2 py-1.5 text-muted hover:text-mal" aria-label={`Borrar foto ${i + 1}`} onClick={() => borrar(i)}><X className="w-4 h-4" /></button>
            </span>
          ))}
        </div>
      )}
      {foto
        ? <BotonGrande variante="secundario" icon={Camera} onClick={() => setViendo(null)}>Volver a la cámara</BotonGrande>
        : (
          <BotonGrande variante={fotos.length ? 'secundario' : 'primario'} icon={fotos.length ? Plus : Camera} disabled={estado !== 'lista' || lleno} onClick={sacar}>
            {lleno ? `Máximo ${MAX_FOTOS} fotos` : fotos.length ? 'Sacar otra foto' : 'Sacar foto'}
          </BotonGrande>
        )}
      {fotos.length > 0 && <BotonGrande icon={Send} onClick={() => onListo(fotos)}>Enviar ({fotos.length} {fotos.length === 1 ? 'foto' : 'fotos'})</BotonGrande>}
    </div>
  );
});

/* ---------------- Identificación: DNI y selfie ---------------- */

function PasoDni({ form, valor, onListo }) {
  const [dni, setDni] = useState(valor || '');
  const limpio = dni.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  const valido = limpio.length >= 3 && limpio.length <= 20;
  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-borde p-5 space-y-3">
        <div className="text-xs text-muted font-bold uppercase">Paso 1 de 2 · Identificación</div>
        <label className="block">
          <span className="text-lg font-bold text-tx">Ingresá tu número de documento</span>
          <input
            autoFocus autoCapitalize="characters" autoComplete="off" maxLength={24} placeholder="Sin puntos ni guiones"
            value={dni} onChange={(e) => setDni(e.target.value.replace(/[^0-9A-Za-z]/g, '').toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && valido && onListo(limpio)}
            className="mt-2 w-full rounded-xl border border-borde px-4 py-3 text-2xl font-bold tracking-widest tabular-nums text-tx focus:outline-none focus:border-marca"
          />
        </label>
        {dni && !valido && <p className="text-xs text-mal">Ingresá tu número de documento completo.</p>}
      </div>
      <div className="bg-sec rounded-2xl p-4 text-sm text-tx2 space-y-1.5">
        {form.tipo === 'stock'
          ? <p>Después te vamos a pedir una <b>selfie</b>. Cuando la confirmes empiezan a correr los <b>{form.minutos || 30} minutos</b> para contar los {form.tomas.length} productos.</p>
          : <p>Después te vamos a pedir una <b>selfie</b>. Cuando la confirmes empiezan a correr los <b>{form.minutos || 15} minutos</b> para grabar las {form.tomas.length} tomas{form.tomas.length > 1 ? <> (al llegar a la última, el total pasa a <b>{form.minutos_ultima || 20} minutos</b>)</> : null}.</p>}
      </div>
      <BotonGrande icon={ArrowRight} disabled={!valido} onClick={() => onListo(limpio)}>Siguiente</BotonGrande>
    </div>
  );
}

// Selfie con la cámara frontal. La vista va espejada (como un espejo); la foto se guarda derecha.
function PasoSelfie({ form, onVolver, onListo, enviando, simulada }) {
  const video = useRef(null);
  const stream = useRef(null);
  const [foto, setFoto] = useState(null); // { url, b64 }
  const [estado, setEstado] = useState('preparando'); // preparando | lista | sin_camara

  const abrirCamara = useCallback(async () => {
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 960 } }, audio: false });
      if (video.current) { video.current.srcObject = stream.current; await video.current.play().catch(() => {}); }
      setEstado('lista');
    } catch {
      setEstado(simulada ? 'lista' : 'sin_camara');
    }
  }, [simulada]);

  useEffect(() => {
    abrirCamara();
    return () => stream.current?.getTracks().forEach((t) => t.stop());
  }, [abrirCamara]);

  function sacar() {
    const v = video.current;
    const lienzo = document.createElement('canvas');
    const w = v?.videoWidth || 480;
    const h = v?.videoHeight || 480;
    const escala = Math.min(1, 960 / Math.max(w, h));
    lienzo.width = Math.round(w * escala);
    lienzo.height = Math.round(h * escala);
    const c = lienzo.getContext('2d');
    if (v?.videoWidth) c.drawImage(v, 0, 0, lienzo.width, lienzo.height);
    else { c.fillStyle = '#F4F4F6'; c.fillRect(0, 0, lienzo.width, lienzo.height); c.fillStyle = '#8A8F98'; c.font = '28px sans-serif'; c.fillText('Selfie (demo)', 150, 240); }
    const url = lienzo.toDataURL('image/jpeg', 0.85);
    setFoto({ url, b64: url.split(',')[1] });
  }

  if (estado === 'sin_camara') {
    return (
      <div className="rounded-2xl border border-mal/30 bg-mal-bg p-5 text-sm text-tx">
        <AlertTriangle className="w-5 h-5 text-mal mb-2" />
        No se pudo usar la cámara frontal. Revisá que el navegador tenga permiso de cámara y volvé a intentar.
        <div className="mt-3"><BotonGrande variante="secundario" icon={Camera} onClick={abrirCamara}>Reintentar</BotonGrande></div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-borde p-5">
        <div className="text-xs text-muted font-bold uppercase">Paso 2 de 2 · Identificación</div>
        <div className="text-lg font-bold text-tx mt-0.5">Sacate una selfie</div>
        <p className="text-sm text-tx2 mt-1">Que se vea bien tu cara. Al confirmarla empieza a correr el tiempo del formulario.</p>
      </div>
      <div className="relative mx-auto w-full max-w-sm aspect-square rounded-full overflow-hidden bg-tx">
        <video ref={video} playsInline muted className={`w-full h-full object-cover -scale-x-100 ${foto ? 'hidden' : ''}`} />
        {foto && <img src={foto.url} alt="Selfie" className="w-full h-full object-cover" />}
        {estado === 'preparando' && <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="w-8 h-8 text-white girar" /></div>}
        {simulada && !stream.current && !foto && <div className="absolute inset-0 flex flex-col items-center justify-center text-white/70 text-sm gap-2"><Camera className="w-8 h-8" />Cámara simulada (demo)</div>}
      </div>
      {!foto
        ? <BotonGrande icon={Camera} disabled={estado !== 'lista'} onClick={sacar}>Sacar foto</BotonGrande>
        : (
          <div className="grid grid-cols-2 gap-3">
            <BotonGrande variante="secundario" icon={RotateCcw} disabled={enviando} onClick={() => setFoto(null)}>Sacar otra</BotonGrande>
            <BotonGrande icon={enviando ? Loader2 : CheckCircle2} disabled={enviando} onClick={() => onListo(foto.b64)}>{enviando ? 'Guardando…' : 'Usar esta foto'}</BotonGrande>
          </div>
        )}
      <button type="button" className="w-full text-sm text-muted py-1" disabled={enviando} onClick={onVolver}>Volver a cargar el DNI</button>
    </div>
  );
}

/* ---------------- Página ---------------- */
// stock: se abrió desde un link de control de stock (/conteo/...): se ve con su propio estilo desde el principio.
export default function Tablet({ stock: porRuta = false }) {
  const { token } = useParams();
  const demo = token === 'demo';
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [paso, setPaso] = useState('dni'); // dni | selfie | toma | enviando | fin | cancelado
  const [dni, setDni] = useState('');
  const [identificando, setIdentificando] = useState(false);
  const [indice, setIndice] = useState(0);
  const [cancelar, setCancelar] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [progreso, setProgreso] = useState(0);
  const resto = useCuentaRegresiva(form?.limite);
  const terminado = useRef(false);
  const grabadora = useRef(null);
  const subiendo = useRef(null); // promesa de la subida en curso
  const cerrando = useRef(false); // se terminó el tiempo: se envía lo grabado y se cierra

  useEffect(() => {
    api.abrir(token).then((f) => {
      setForm(f);
      // Si ya se identificó (por ejemplo, se recargó la tablet), sigue en la primera toma sin hacer.
      if (f.identificado) {
        const i = f.tomas.findIndex((t) => !t.hecha);
        setIndice(Math.max(0, i));
        setPaso('toma');
      }
    }).catch((e) => setError(e.message));
  }, [token]);

  const finalizar = useCallback(async () => {
    if (terminado.current) return;
    terminado.current = true;
    try { await api.terminar(token); } catch { /* el cierre por tiempo lo hace la tarea programada */ }
    setPaso('fin');
  }, [token]);

  // Se terminó el tiempo: lo que esté grabado (o subiéndose) se envía igual y después se cierra.
  useEffect(() => {
    if (resto !== 0 || !form || ['fin', 'cancelado', 'dni', 'selfie'].includes(paso) || cerrando.current) return;
    cerrando.current = true;
    (async () => {
      if (subiendo.current) {
        await subiendo.current;
      } else if (paso === 'toma') {
        const clips = (await grabadora.current?.entregar?.()) || [];
        if (clips.length) {
          setAviso('Se terminó el tiempo: estamos enviando lo que grabaste.');
          await subir(clips, form.tomas[indice].id).catch(() => {});
        }
      }
      await finalizar();
    })();
  }, [resto, form, paso, finalizar]); // eslint-disable-line react-hooks/exhaustive-deps

  async function subir(clips, tomaId) {
    setPaso('enviando');
    setProgreso(0);
    const r = await api.enviarToma({ token, toma: tomaId, clips, onProgreso: setProgreso });
    // Si con esta toma queda solo la última, el servidor estira el límite (ventana_ultima_toma_min).
    if (r?.limite && form?.limite && Date.parse(r.limite) > Date.parse(form.limite)) {
      setForm((f) => ({ ...f, limite: r.limite }));
      if (!cerrando.current) setAviso(`Llegaste a la última toma: el tiempo total se extendió a ${form.minutos_ultima || 20} minutos.`);
    }
    return r;
  }

  // Sube los videos y sigue enseguida: la IA los analiza después, en el servidor.
  async function enviarToma(clips) {
    const toma = form.tomas[indice];
    setAviso(null);
    const p = subir(clips, toma.id).catch((e) => setAviso(`No se pudo enviar la toma: ${e.message}`));
    subiendo.current = p;
    await p;
    subiendo.current = null;
    if (cerrando.current) return; // el cierre por tiempo se encarga
    if (indice + 1 < form.tomas.length) { setIndice(indice + 1); setPaso('toma'); } else { await finalizar(); }
  }

  // DNI + selfie: el servidor guarda la selfie y arranca el reloj. Después va directo a la primera toma.
  async function identificarse(b64) {
    setIdentificando(true);
    setAviso(null);
    try {
      const f = await api.identificar({ token, dni, selfie: b64, form });
      setForm(f);
      setIndice(0);
      setPaso('toma');
    } catch (e) {
      setAviso(e.message);
      if (/DNI/.test(e.message)) setPaso('dni');
    } finally {
      setIdentificando(false);
    }
  }

  async function confirmarCancelacion(motivo) {
    try { await api.cancelar(token, motivo); } catch { /* sin conexión: queda registrado por vencimiento */ }
    setCancelar(false);
    setPaso('cancelado');
  }

  const esStock = porRuta || form?.tipo === 'stock';
  const conEstilo = (x) => <EsStock.Provider value={esStock}>{x}</EsStock.Provider>;

  if (error) {
    return conEstilo(
      <Pantalla>
        <div className="bg-white rounded-2xl border border-borde p-6 text-center mt-10">
          <AlertTriangle className="w-10 h-10 text-medio mx-auto mb-3" />
          <div className="text-lg font-bold text-tx">{error}</div>
          <p className="text-sm text-tx2 mt-2">Si necesitás un formulario nuevo, avisá a auditoría.</p>
        </div>
      </Pantalla>
    );
  }
  if (!form) return conEstilo(<Pantalla><div className="flex justify-center mt-16"><Loader2 className="w-8 h-8 text-marca girar" /></div></Pantalla>);

  if (paso === 'fin' || paso === 'cancelado') {
    return conEstilo(
      <Pantalla>
        <div className="bg-white rounded-2xl border border-borde p-8 text-center mt-10">
          {paso === 'fin' ? <CheckCircle2 className="w-12 h-12 text-ok mx-auto mb-3" /> : <AlertTriangle className="w-12 h-12 text-medio mx-auto mb-3" />}
          <div className="text-xl font-bold text-tx">{paso === 'fin' ? '¡Listo, gracias!' : 'Formulario cancelado'}</div>
          <p className="text-sm text-tx2 mt-2">{paso === 'fin'
            ? (esStock ? 'Los conteos se enviaron. Ya podés seguir con tu trabajo.' : 'Las tomas se enviaron. Ya podés seguir con tu trabajo.')
            : 'Auditoría va a decidir si te envía un formulario nuevo. Va a aparecer en esta tablet.'}</p>
          {demo && <a href="#/" className="inline-block mt-4 text-sm text-marca font-semibold">Volver al panel</a>}
        </div>
      </Pantalla>
    );
  }

  const toma = form.tomas[indice];
  return conEstilo(
    <Pantalla>
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <div className="text-xs text-muted">{esStock ? 'Control de stock' : form.tipo === 'mensual' ? 'Relevamiento mensual' : 'Auditoría autogestionada'}</div>
          <div className="text-xl font-bold text-tx">{form.tienda.nombre}</div>
        </div>
        <Reloj segundos={resto} />
      </div>

      {['dni', 'selfie'].includes(paso) && aviso && <div className="rounded-xl bg-mal-bg border border-mal/30 px-3 py-2 text-sm text-tx mb-4">{aviso}</div>}
      {paso === 'dni' && <PasoDni form={form} valor={dni} onListo={(v) => { setDni(v); setAviso(null); setPaso('selfie'); }} />}
      {paso === 'selfie' && <PasoSelfie form={form} enviando={identificando} simulada={demo} onVolver={() => setPaso('dni')} onListo={identificarse} />}

      {(paso === 'toma' || paso === 'enviando') && (
        <div className="space-y-4">
          <div className="flex gap-1.5">
            {form.tomas.map((t, i) => <div key={t.id} className={`h-1.5 flex-1 rounded-full ${i < indice ? 'bg-ok' : i === indice ? 'bg-marca' : 'bg-borde'}`} />)}
          </div>
          <div className="bg-white rounded-2xl border border-borde p-5">
            <div className="text-xs text-muted font-bold uppercase">{esStock ? `Producto ${indice + 1} de ${form.tomas.length} · ${toma.modo === 'foto' ? 'con fotos' : 'con video'}` : `Toma ${indice + 1} de ${form.tomas.length}`}</div>
            <div className="text-lg font-bold text-tx mt-0.5">{toma.nombre}</div>
            <p className="text-sm text-tx2 mt-1.5">{toma.instruccion}</p>
            {toma.mostrar?.length > 0 ? (
              <div className="mt-3 rounded-xl bg-marca-bg border border-marca/20 p-3">
                <div className="text-xs font-bold text-marca uppercase mb-2 inline-flex items-center gap-1.5"><ListChecks className="w-4 h-4" />Tenés que mostrar todo esto</div>
                <ol className="space-y-1.5">
                  {toma.mostrar.map((m, i) => <li key={m} className="text-sm text-tx bg-white rounded-lg px-3 py-2 flex gap-2"><b className="text-marca">{i + 1}.</b><span>{m}</span></li>)}
                </ol>
                <p className="text-[11px] text-tx2 mt-2">{toma.modo === 'foto' ? 'Lo que no se vea en las fotos cuenta como no cumplido.' : 'Lo que no se vea en el video cuenta como no cumplido.'}</p>
              </div>
            ) : toma.id === 'T3' && form.productos?.length > 0 && (
              <ol className="mt-3 space-y-1.5">
                {form.productos.map((p, i) => <li key={p} className="text-sm text-tx bg-sec rounded-xl px-3 py-2"><b className="text-marca mr-1.5">{i + 1}.</b>{p}</li>)}
              </ol>
            )}
            {toma.modo !== 'foto' && <p className="text-[11px] text-muted mt-3">Podés grabar uno o varios videos de hasta {(form.max_video_seg || 120) >= 60 ? `${Math.round((form.max_video_seg || 120) / 6) / 10} min` : `${form.max_video_seg} s`}.</p>}
          </div>
          {aviso && <div className="rounded-xl bg-medio-bg border border-medio/30 px-3 py-2 text-sm text-tx2">{aviso}</div>}
          {paso === 'enviando'
            ? (
              <div className="bg-white rounded-2xl border border-borde p-8 flex flex-col items-center gap-3 text-sm text-tx2">
                <Loader2 className="w-8 h-8 text-marca girar" />
                {progreso < 100 ? `Subiendo ${progreso}%…` : 'Guardando la toma…'}
                <div className="w-full max-w-xs h-2 rounded-full bg-sec overflow-hidden"><div className="h-full bg-marca transition-all" style={{ width: `${progreso}%` }} /></div>
                <span className="text-[11px] text-muted">No cierres esta pantalla.</span>
              </div>
            )
            : toma.modo === 'foto'
              ? <Fotografa ref={grabadora} key={toma.id} onListo={enviarToma} simulada={token === 'demo'} />
              : <Grabadora ref={grabadora} key={toma.id} maxSeg={form.max_video_seg || 120} onListo={enviarToma} simulada={token === 'demo'} />}
        </div>
      )}

      {!['enviando'].includes(paso) && (
        <div className="mt-6">
          <BotonGrande variante="peligro" icon={UserRound} onClick={() => setCancelar(true)}>Cancelar: estoy atendiendo</BotonGrande>
        </div>
      )}

      {cancelar && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4">
          <div className="absolute inset-0 bg-tx/40" onClick={() => setCancelar(false)} />
          <div className="relative bg-white rounded-2xl border border-borde w-full max-w-md p-5 space-y-3">
            <div className="text-lg font-bold text-tx">¿Por qué cancelás?</div>
            <p className="text-sm text-tx2">El formulario se anula sin puntaje y queda registrado. Auditoría puede enviarte uno nuevo.</p>
            {['Entró un cliente', 'Hay mucha gente en la tienda', 'Estoy solo/a en la tienda'].map((m) => (
              <BotonGrande key={m} variante="secundario" onClick={() => confirmarCancelacion(m)}>{m}</BotonGrande>
            ))}
            <button className="w-full text-sm text-muted py-2" onClick={() => setCancelar(false)}>Seguir con el formulario</button>
          </div>
        </div>
      )}
      {demo && <p className="text-center text-[11px] text-muted mt-6">Modo demo: no se suben videos ni se envía nada. <a href="#/" className="text-marca font-semibold">Volver al panel</a></p>}
    </Pantalla>
  );
}
