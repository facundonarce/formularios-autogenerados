// Definiciones compartidas entre el frontend, las funciones /api y el script de carga.
export { PESOS, MODULOS, PREGUNTAS, TIENDAS } from './catalog-data.js';

// Tomas guiadas. Las T* van en el formulario semanal; las M* en el relevamiento mensual.
export const TOMAS = [
  { id: 'T1', nombre: 'Fachada y vidriera', tipo: 'semanal', medio: 'video', segundos_min: 20,
    instruccion: 'Parate en la vereda frente a la tienda. Grabá la fachada completa y después recorré la vidriera de punta a punta, despacio.',
    mostrar: "Fachada completa del local; Vereda frente al local; Vidriera de punta a punta, despacio; Cada producto de la vidriera con su cartel de precio" },
  { id: 'T2', nombre: 'Recorrido del salón', tipo: 'semanal', medio: 'video', segundos_min: 30,
    instruccion: 'Desde la entrada, recorré todo el salón despacio, mostrando pisos, tarimas, espejos, plantas y la TV. Terminá enfocando el display del aire o un termómetro.',
    mostrar: "Entrada y alfombra; Pisos de todo el salón; Tarimas; Espejos; Plantas y macetas; TV encendida; Deck de madera; Display del aire acondicionado o termómetro, de cerca y que se lea la temperatura" },
  { id: 'T3', nombre: 'Productos al azar', tipo: 'semanal', medio: 'video', segundos_min: 25,
    instruccion: 'Mostrá de cerca, dando la vuelta completa, cada uno de los productos indicados. Incluí el cartel de precio de cada uno.',
    mostrar: "Cada producto dando la vuelta completa, de cerca; El cartel de precio de cada producto, sobre su acrílico" },
  { id: 'T4', nombre: 'Sector caja', tipo: 'semanal', medio: 'video', segundos_min: 15,
    instruccion: 'Grabá la caja de frente y el mostrador completo, incluyendo los planes de financiación visibles.',
    mostrar: "Caja de frente; Mostrador completo; Cartel de planes de financiación" },
  { id: 'T5', nombre: 'Equipo', tipo: 'semanal', medio: 'video', segundos_min: 15,
    instruccion: 'Primero filmá a cada empleado que esté en la tienda de cuerpo entero, desde unos pasos de distancia, para que se vea toda la ropa (remera, pantalón y calzado). Para mostrarte a vos, pedile a un compañero que te filme o hacelo frente a un espejo. Después filmá de cerca, una por una, las credenciales de todos, incluida la tuya, que se lean bien. No hace falta enfocar la cara.',
    mostrar: "Cada empleado presente de cuerpo entero, desde unos pasos (remera, pantalón y calzado); La credencial de cada empleado presente, de cerca y que se lea" },
  { id: 'T6', nombre: 'Depósito', tipo: 'semanal', medio: 'video', segundos_min: 30,
    instruccion: 'Recorré los pasillos y estanterías del depósito. Mostrá también las escaleras y el sector de insumos. Después, para cada sector de la lista, mostrá de cerca su cartel y lo que hay en ese sector.',
    mostrar: "Pasillos y estanterías completos; Escaleras; Sector de insumos" },
  { id: 'T7', nombre: 'Baño', tipo: 'semanal', medio: 'video', segundos_min: 15,
    instruccion: 'Grabá el baño completo, mostrando papel, toallas, jabón y desodorante de ambiente.',
    mostrar: "Inodoro y piso; Lavatorio y espejo; Papel higiénico; Toallas de mano descartables; Jabón líquido; Desodorante de ambiente" },
  { id: 'T8', nombre: 'Elementos de limpieza', tipo: 'semanal', medio: 'video', segundos_min: 10,
    instruccion: 'Grabá el sector de insumos de limpieza y los utensilios (trapo, microfibras, escoba).',
    mostrar: "Sector de insumos de limpieza completo; Trapo de piso; Microfibras; Escoba o escobillón" },
  { id: 'T9', nombre: 'Debajo del pallet', tipo: 'semanal', medio: 'video', segundos_min: 10,
    instruccion: 'En el depósito, elegí un pallet con pocos productos. Bajá los productos, levantá el pallet con cuidado (si hace falta, pedí ayuda) y filmá de cerca el piso que queda debajo.',
    mostrar: "El pallet elegido, antes de bajar los productos; El pallet levantado; El piso que quedaba debajo, de cerca" },
  { id: 'M1', nombre: 'Botiquín', tipo: 'mensual', medio: 'video', segundos_min: 10,
    instruccion: 'Abrí el botiquín y mostrá su contenido completo.',
    mostrar: "El botiquín abierto; Todo su contenido, de cerca" },
  { id: 'M2', nombre: 'Cartelería', tipo: 'mensual', medio: 'video', segundos_min: 15,
    instruccion: 'Mostrá el cartel de horarios en la puerta, el de mascotas, el de "Estamos filmando" y el cartel de salida del depósito.',
    mostrar: "Cartel de horarios en la puerta; Cartel de mascotas; Cartel \"Estamos filmando\"; Cartel de salida del depósito" },
  { id: 'M3', nombre: 'Equipamiento', tipo: 'mensual', medio: 'video', segundos_min: 15,
    instruccion: 'Mostrá la plancha vertical, el prolongador del plumero y las tablets (con la portada en pantalla).',
    mostrar: "Plancha vertical con vaporizador; Prolongador de techo para plumero; Cada tablet con la portada en pantalla" },
  { id: 'M4', nombre: 'Aire acondicionado', tipo: 'mensual', medio: 'video', segundos_min: 15,
    instruccion: 'Mostrá los equipos de aire y extraé un filtro para mostrarlo de cerca.',
    mostrar: "Cada equipo de aire acondicionado; Un filtro extraído, de cerca" },
  { id: 'M5', nombre: 'Insumos', tipo: 'mensual', medio: 'video', segundos_min: 10,
    instruccion: 'Mostrá el stock de fajas y guantes, y las bolsas de cartón.',
    mostrar: "Stock de fajas; Stock de guantes; Bolsas de cartón" },
  { id: 'M6', nombre: 'Sistema NICOX', tipo: 'mensual', medio: 'video', segundos_min: 10, solo: 'reseller',
    instruccion: 'Mostrá la pantalla del sistema NICOX en uso.',
    mostrar: "La pantalla del sistema NICOX en uso" },
];

// Categorías y ubicaciones para armar los productos de T3.
// Sectores por estado del depósito: todas las tiendas los tienen, cada uno con su cartel ("Partes" solo fuera de Argentina).
// En cada auditoría se piden 3 o 4, rotando para que en dos auditorías con depósito se vean todos.
export const SECTORES_DEPOSITO = ['Esperando partes', 'Outlet', 'Devoluciones', 'Scrap', 'Vendidos a retirar', 'Reservas', 'Zona de control y descarga'];
export const SECTOR_LATAM = 'Partes';
export function sectoresDeTienda(tienda) {
  return String(tienda?.pais || 'Argentina') === 'Argentina' ? SECTORES_DEPOSITO : [...SECTORES_DEPOSITO, SECTOR_LATAM];
}
// Sectores por producto dentro del stock: en cada auditoría se piden 3, con la misma rotación.
export const SECTORES_STOCK = ['Baño', 'Butacas', 'Cunas', 'Diversión', 'Porteo', 'Sillas de comer', 'Cochecitos', 'Mecedoras', 'Bolsos y mochilas', 'Lactancia'];
export const PRODUCTOS_T3 = ['el cochecito', 'la butaca para auto', 'la cuna', 'la silla de comer', 'la mochila', 'el practicuna', 'el andador', 'la bañera'];
export const UBICACIONES_T3 = ['más cerca de la caja', 'más cerca de la entrada', 'más alejado de la vidriera', 'en la tarima principal', 'más cerca del espejo'];

export const CONFIG_DEFAULT = {
  franjas: '10:00-11:00,14:00-15:00',      // hora local de cada tienda
  ventana_apertura_min: 15,                 // minutos para abrir el link
  recordatorio_min: 10,                     // recordatorio en el hilo
  ventana_completar_min: 15,                // minutos para completar una vez abierto
  max_video_seg: 120,                       // duración máxima de cada video (la grabación se corta sola)
  ventana_ultima_toma_min: 20,              // al quedar solo la última toma, el tiempo total pasa a estos minutos
  envio_automatico: 'NO',                   // SI: la tarea programada programa los formularios semanales y mensuales
  tomas_por_formulario: 4,
  ventana_stock_min: 30, // minutos para completar un control de stock (desde la selfie)
  max_productos_stock: 8, // productos por control de stock
  formularios_semanales: 1,
  dias_habiles: '1,2,3,4,5,6',              // 1 = lunes ... 7 = domingo
  max_reenvios: 2,
  umbral_confianza: 70,
  cruce_camaras: 0.25,                      // proporción de formularios para cotejar con cámaras
  feriados: '',                             // ej: AR:2026-12-08,PE:2026-12-08
};

export const USUARIOS = [
  { email: 'facundoarce@biamex.com', nombre: 'Facundo Arce', rol: 'admin' },
  { email: 'reporting@carestino.com', nombre: 'Reporting', rol: 'responsable' },
];

// Estados de un formulario.
export const ESTADOS = {
  programado: 'Programado',
  enviado: 'Enviado',
  abierto: 'En curso',
  completado: 'Completado',
  cancelado: 'Cancelado',
  vencido: 'Vencido',
  no_realizado: 'No realizado',
  anulado: 'Anulado',
};

// Estructura del Google Sheet: una pestaña por tabla, la primera fila son los encabezados.
export const SHEET_SCHEMA = {
  Tiendas: ['id', 'nombre', 'tipo', 'pais', 'timezone', 'clave', 'slack_channel', 'activa', 'franjas'],
  Preguntas: ['num', 'texto', 'modulo', 'impacto', 'positivo', 'tipo_respuesta', 'aplica_a', 'tratamiento', 'toma', 'texto_incidencia', 'producto', 'criterio'],
  Tomas: ['id', 'nombre', 'tipo', 'medio', 'segundos_min', 'instruccion', 'solo', 'mostrar'],
  Formularios: ['id', 'token', 'tienda_id', 'tipo', 'estado', 'programado_para', 'enviado_at', 'recordado_at', 'abierto_at', 'completado_at',
    'tomas', 'productos', 'codigo', 'origen_id', 'reenvio_n', 'reenviado_por', 'cancel_motivo', 'slack_channel', 'slack_ts', 'cruce_camaras', 'cruce_resultado', 'cruce_por',
    'dni', 'selfie_id', 'iniciado_at', 'reporte_at', 'tomas_faltantes', 'motivo_envio', 'sectores', 'sectores_stock'],
  Evidencias: ['id', 'formulario_id', 'toma', 'archivo_id', 'url', 'segundos', 'codigo_ok', 'creado_at', 'evaluado_at', 'error'],
  Respuestas: ['id', 'formulario_id', 'tienda_id', 'fecha', 'pregunta', 'respuesta', 'confianza', 'motivo', 'segundo', 'revision', 'respuesta_final', 'revisado_por', 'revisado_at', 'captura'],
  // Control de stock: la base (qué hay en sistema y qué contar) y un conteo por producto pedido.
  // Base de stock: una fila por producto y tienda. "tienda" puede ser el id o el nombre; "categoria" es opcional
  // (si está, la tablet pide el cartel de ese sector).
  Stock: ['sku', 'nombre', 'tienda', 'stock', 'categoria'],
  Conteos: ['id', 'formulario_id', 'tienda_id', 'sku', 'producto', 'color', 'categoria', 'stock_sistema', 'modo',
    'contado', 'diferencia', 'etiqueta_coincide', 'reglas', 'motivo', 'confianza', 'segundo', 'captura', 'evaluado_at'],
  Usuarios: ['email', 'nombre', 'rol'],
  Config: ['clave', 'valor'],
};
