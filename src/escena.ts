// src/escena.ts
// Fase 3: Sistema de partículas genérico estilo Shuriken con billboards esféricos (4 familias),
// interpolaciones no lineales (Cubic, Elastic, Bounce, Back) y steering behaviors cinemáticos.

import { mat4, vec3 } from 'gl-matrix';
import type { ReadonlyVec3 } from 'gl-matrix';
import { ATTRIB, createFixedFunction, LIGHTING, TEXTURE_2D } from './vendor/ff/ff';
import { Geometry, buildPlane, buildBox, buildSphere, buildQuad, buildWedge, buildMuro } from './geometria';
import { crearTexturaColor, cargarTextura, usarTextura } from './texturas';
import urlSuelo from './assets/texturas/suelo.png';
import urlMuro from './assets/texturas/muro.png';
import urlCaja from './assets/texturas/caja.png';
import urlFuente from './assets/fuentes/BoldPixels-white.png';
import urlPalmera from './assets/texturas/palmera.png';
import urlArbusto from './assets/texturas/arbusto.png';
import urlCieloLados from './assets/texturas/cielo_lados.png';
import urlCieloArriba from './assets/texturas/cielo_arriba.png';
import urlBlindaje from './assets/texturas/blindaje.png';
import { crearTextoHUD } from './texto';
import { teclado, iniciarControles, sePresiono, finDeCuadro } from './controles';
import { NodoEscena } from './arbol';
import { TipoCamara, NOMBRE_CAMARA, siguienteCamara, calcularVistaCamara } from './camaras';
import { AABB, crearAABB, colisionAABB, colisionEsferaAABB } from './colisiones';
import { iniciarMusica, alternarMusica } from './audio';
import { crearSistemaLaser } from './laser';
import { SistemaParticulas, EmisorParticulas } from './particulas';
import { easeOutCubic, easeInOutCubic, easeOutElastic, easeOutBounce, easeOutBack, linear, interpolarNumero } from './easing';
import { DronIA, actualizarSteeringDrones } from './steering';

type ColorRGBA = [number, number, number, number];

interface PaletaTanque {
  nombre: string;
  primario: ColorRGBA;
  primarioClaro: ColorRGBA;
  primarioOscuro: ColorRGBA;
  secundario: ColorRGBA;
  acento: ColorRGBA;
  neon: ColorRGBA;
  propulsor: ColorRGBA;
}

interface Obstaculo {
  centro: [number, number, number];
  tamano: [number, number, number];
  caja: AABB;
  destructible: boolean;
  activo: boolean;
  nodo: NodoEscena;
}

const PALETAS_TANQUE: PaletaTanque[] = [
  {
    nombre: 'TACTICO NOMADA',
    primario: [0.33, 0.40, 0.39, 1.0],
    primarioClaro: [0.43, 0.50, 0.48, 1.0],
    primarioOscuro: [0.22, 0.27, 0.27, 1.0],
    secundario: [0.13, 0.15, 0.17, 1.0],
    acento: [0.58, 0.50, 0.38, 1.0],
    neon: [0.08, 0.88, 0.96, 1.0],
    propulsor: [0.95, 0.45, 0.12, 1.0],
  },
  {
    nombre: 'MILITECH ARENA',
    primario: [0.43, 0.37, 0.30, 1.0],
    primarioClaro: [0.54, 0.47, 0.38, 1.0],
    primarioOscuro: [0.28, 0.24, 0.20, 1.0],
    secundario: [0.15, 0.15, 0.14, 1.0],
    acento: [0.76, 0.68, 0.52, 1.0],
    neon: [0.98, 0.72, 0.18, 1.0],
    propulsor: [0.95, 0.35, 0.10, 1.0],
  },
  {
    nombre: 'CALLEJERO NEON',
    primario: [0.92, 0.85, 0.08, 1.0],
    primarioClaro: [0.99, 0.93, 0.22, 1.0],
    primarioOscuro: [0.64, 0.58, 0.06, 1.0],
    secundario: [0.11, 0.12, 0.17, 1.0],
    acento: [0.20, 0.22, 0.28, 1.0],
    neon: [0.0, 0.94, 1.0, 1.0],
    propulsor: [1.0, 0.08, 0.45, 1.0],
  },
  {
    nombre: 'CORPO CARMESI',
    primario: [0.64, 0.10, 0.16, 1.0],
    primarioClaro: [0.78, 0.15, 0.21, 1.0],
    primarioOscuro: [0.40, 0.07, 0.11, 1.0],
    secundario: [0.10, 0.10, 0.12, 1.0],
    acento: [0.30, 0.31, 0.35, 1.0],
    neon: [1.0, 0.22, 0.22, 1.0],
    propulsor: [1.0, 0.52, 0.08, 1.0],
  },
];

function createVAO(gl: WebGL2RenderingContext, geom: Geometry) {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);

  const vBuffer = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, vBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, geom.vertices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(ATTRIB.POSITION);
  gl.vertexAttribPointer(ATTRIB.POSITION, 3, gl.FLOAT, false, 0, 0);

  const uvBuffer = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, geom.uvs, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(ATTRIB.UV);
  gl.vertexAttribPointer(ATTRIB.UV, 2, gl.FLOAT, false, 0, 0);

  const iBuffer = gl.createBuffer()!;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return vao;
}

export function iniciarJuego(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('webgl2');
  if (!ctx) throw new Error('WebGL2 no está disponible.');
  const gl: WebGL2RenderingContext = ctx;

  // La validación de la FF revisa errores en cada dibujo: solo se usa con `npm run dev`
  const ff = createFixedFunction(gl, { debug: import.meta.env.DEV });
  ff.disable(LIGHTING);
  ff.enable(TEXTURE_2D);
  const texturaBlanca = crearTexturaColor(gl);

  const texSuelo = cargarTextura(gl, urlSuelo, { repetir: true, mipmaps: true });
  const texMuro = cargarTextura(gl, urlMuro, { repetir: true, mipmaps: true });
  const texCaja = cargarTextura(gl, urlCaja, { mipmaps: true });
  const texFuente = cargarTextura(gl, urlFuente, { filtro: gl.NEAREST });
  const texPalmera = cargarTextura(gl, urlPalmera, { mipmaps: true });
  const texArbusto = cargarTextura(gl, urlArbusto, { mipmaps: true });
  const texCieloLados = cargarTextura(gl, urlCieloLados, { mipmaps: true });
  const texCieloArriba = cargarTextura(gl, urlCieloArriba, { mipmaps: true });
  const texBlindaje = cargarTextura(gl, urlBlindaje, { mipmaps: true });

  const BLANCO: ColorRGBA = [1, 1, 1, 1];
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0.05, 0.06, 0.13, 1.0);

  // ─── Constantes del mundo ───────────────────────────────────────────
  const MITAD_TERRENO = 40;
  const RADIO_BALA = 0.28;
  const RADIO_OBJETIVO = 1.5;
  const GRAVEDAD = 9.8;
  const FUERZAS = [0, 14, 19, 24];
  const PASO_FISICA = 1 / 120;
  const DISTANCIA_MIN_ESTELA = 8;
  const TANQUE_AABB_TAMANO: [number, number, number] = [3.6, 1.5, 3.6];

  // ─── Geometrías en la GPU ───────────────────────────────────────────
  const planoGeom = buildPlane(MITAD_TERRENO * 2, MITAD_TERRENO * 2, 10);
  const vaoSuelo = createVAO(gl, planoGeom);

  const cajaGeom = buildBox(1, 1, 1);
  const vaoCaja = createVAO(gl, cajaGeom);

  const cunaGeom = buildWedge(1, 1, 1);
  const vaoCuna = createVAO(gl, cunaGeom);

  const esferaGeom = buildSphere(1, 20, 20);
  const vaoEsfera = createVAO(gl, esferaGeom);

  const quadGeom = buildQuad(1, 1);
  const vaoQuad = createVAO(gl, quadGeom);

  function crearDibujador(
    vao: WebGLVertexArrayObject,
    count: number,
    obtenerColor: () => ColorRGBA,
    textura: WebGLTexture = texturaBlanca,
  ) {
    return (matrizMundo: mat4) => {
      ff.setModelMatrix(matrizMundo);
      ff.setColor(obtenerColor());
      usarTextura(gl, textura);
      gl.bindVertexArray(vao);
      ff.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
    };
  }

  const dibujarCaja = (obtenerColor: () => ColorRGBA, textura?: WebGLTexture) =>
    crearDibujador(vaoCaja, cajaGeom.indices.length, obtenerColor, textura);
  const dibujarCuna = (obtenerColor: () => ColorRGBA, textura?: WebGLTexture) =>
    crearDibujador(vaoCuna, cunaGeom.indices.length, obtenerColor, textura);
  const dibujarEsfera = (obtenerColor: () => ColorRGBA, textura?: WebGLTexture) =>
    crearDibujador(vaoEsfera, esferaGeom.indices.length, obtenerColor, textura);

  // ─── Estado del juego ───────────────────────────────────────────────
  let tanqueX = 0;
  let tanqueY = 0;
  let tanqueZ = 15;
  let anguloCuerpo = 0;
  let anguloTorreta = 0;
  let canonAngle = 20;

  let cayendo = false;
  let velocidadY = 0;

  let nivelFuerza = 1;
  let balaDisponible = true;
  let puntaje = 0;
  let acumulador = 0;
  let reloj = 0;

  // Estados de efectos no lineales y toggles de Fase 3
  let tiempoRetrocesoCanon = 1; // 0..1 para easeOutElastic del cañón al disparar
  let tiempoPopPuntaje = 1;     // 0..1 para easeOutBounce al anotar puntos
  let tiempoTurboManual = 0;    // segundos de turbo restantes (tecla T)
  let intensidadTurbo = 0;      // 0..1, sube y baja con suavidad según el turbo
  let iaDronesActiva = true;    // toggle steering behaviors (tecla I)

  let indicePaleta = 0;
  let camaraActual: TipoCamara = 'TERCERA_PERSONA';
  const posCamara = vec3.create();
  const posTanqueVec = vec3.create();
  const direccionEscape = vec3.create();

  const paletaActual = () => PALETAS_TANQUE[indicePaleta];

  const COLOR_FUERZA_APAGADA: ColorRGBA = [0.12, 0.15, 0.24, 0.85];
  const COLORES_FUERZA_ACTIVA: ColorRGBA[] = [
    [0.0, 0.94, 1.0, 1.0],
    [0.98, 0.92, 0.06, 1.0],
    [1.0, 0.15, 0.35, 1.0],
  ];

  const bala = {
    p0: vec3.create(),
    v0: vec3.create(),
    t: 0,
    pos: vec3.create(),
    velActual: vec3.create(),
  };

  // ─── Árbol de Escena 3D ─────────────────────────────────────────────
  const raiz = new NodoEscena('raiz_3d');

  // 1. Suelo
  const nodoSuelo = raiz.agregarHijo(new NodoEscena('suelo'));
  nodoSuelo.dibujar = crearDibujador(vaoSuelo, planoGeom.indices.length, () => BLANCO, texSuelo);

  // 2. Obstáculos 3D
  const configuracionObstaculos: {
    x: number;
    z: number;
    tamano: [number, number, number];
    destructible: boolean;
  }[] = [
    { x: -10, z: 5,   tamano: [8, 2.8, 1.8],  destructible: false },
    { x:  12, z: 4,   tamano: [1.8, 2.8, 9],  destructible: false },
    { x:   0, z: -8,  tamano: [10, 3.0, 2.0], destructible: false },
    { x: -20, z: -14, tamano: [2.2, 4.0, 12], destructible: false },
    { x:  22, z: -18, tamano: [12, 3.5, 2.2], destructible: false },
    { x: -16, z: 22,  tamano: [9, 2.6, 2.0],  destructible: false },
    { x:  18, z: 22,  tamano: [2.0, 2.6, 8],  destructible: false },

    { x:  -5, z: 5,   tamano: [2.4, 2.4, 2.4], destructible: true },
    { x:   6, z: 10,  tamano: [2.4, 2.4, 2.4], destructible: true },
    { x:  -9, z: -14, tamano: [2.6, 2.6, 2.6], destructible: true },
    { x:  10, z: -6,  tamano: [2.6, 2.6, 2.6], destructible: true },
    { x:   0, z: -18, tamano: [2.8, 2.8, 2.8], destructible: true },
  ];

  const obstaculos: Obstaculo[] = [];
  const ANCHO_TILE_MURO = 4;
  const nodoGrupoObstaculos = raiz.agregarHijo(new NodoEscena('obstaculos'));

  configuracionObstaculos.forEach((cfg, idx) => {
    const centro: [number, number, number] = [cfg.x, cfg.tamano[1] / 2, cfg.z];
    const nodoObs = nodoGrupoObstaculos.agregarHijo(new NodoEscena(`obstaculo_${idx}`));
    nodoObs.posicion = [...centro];

    const mallaCuerpo = nodoObs.agregarHijo(new NodoEscena(`obs_cuerpo_${idx}`));

    if (cfg.destructible) {
      mallaCuerpo.escala = [...cfg.tamano];
      mallaCuerpo.dibujar = dibujarCaja(() => BLANCO, texCaja);
    } else {
      const muroGeom = buildMuro(cfg.tamano[0], cfg.tamano[1], cfg.tamano[2], ANCHO_TILE_MURO);
      const vaoMuro = createVAO(gl, muroGeom);
      mallaCuerpo.dibujar = crearDibujador(vaoMuro, muroGeom.indices.length, () => BLANCO, texMuro);

      const mallaFranja = nodoObs.agregarHijo(new NodoEscena(`obs_franja_${idx}`));
      mallaFranja.posicion = [0, cfg.tamano[1] / 2 - 0.14, 0];
      mallaFranja.escala = [cfg.tamano[0] + 0.06, 0.14, cfg.tamano[2] + 0.06];
      mallaFranja.dibujar = dibujarCaja(() => [0.0, 0.82, 0.95, 1.0]);
    }

    obstaculos.push({
      centro,
      tamano: cfg.tamano,
      caja: crearAABB(centro, cfg.tamano),
      destructible: cfg.destructible,
      activo: true,
      nodo: nodoObs,
    });
  });

  // 3. Drones objetivo con Steering Behaviors (Wander + Evade + Arrive)
  const datosObjetivos: DronIA[] = [
    { posBase: [-12, 4.5, -5], pos: [-12, 4.5, -5], vel: vec3.create(), anguloWander: 0.4, orientacionY: 0, vivo: true, nodo: new NodoEscena('dron_1') },
    { posBase: [14, 6.0, -15], pos: [14, 6.0, -15], vel: vec3.create(), anguloWander: 2.1, orientacionY: 0, vivo: true, nodo: new NodoEscena('dron_2') },
    { posBase: [0, 8.0, -28],  pos: [0, 8.0, -28],  vel: vec3.create(), anguloWander: 4.5, orientacionY: 0, vivo: true, nodo: new NodoEscena('dron_3') },
  ];

  for (const obj of datosObjetivos) {
    obj.nodo.posicion = [...obj.pos];
    obj.nodo.escala = [RADIO_OBJETIVO, RADIO_OBJETIVO, RADIO_OBJETIVO];
    obj.nodo.dibujar = dibujarEsfera(() => [1.0, 0.22, 0.26, 1.0]);
    raiz.agregarHijo(obj.nodo);
  }

  // 4. Proyectil en vuelo
  const nodoBalaVuelo = raiz.agregarHijo(new NodoEscena('bala_vuelo'));
  nodoBalaVuelo.escala = [RADIO_BALA, RADIO_BALA, RADIO_BALA];
  nodoBalaVuelo.visible = false;
  nodoBalaVuelo.dibujar = dibujarEsfera(() => paletaActual().neon);

  // 5. Hovertank
  const nodoTanque = raiz.agregarHijo(new NodoEscena('tanque'));

  function agregarPieza(
    padre: NodoEscena,
    nombre: string,
    forma: 'caja' | 'cuna',
    pos: [number, number, number],
    esc: [number, number, number],
    obtenerColor: () => ColorRGBA,
    rot: [number, number, number] = [0, 0, 0],
  ) {
    const n = padre.agregarHijo(new NodoEscena(nombre));
    n.posicion = pos;
    n.escala = esc;
    n.rotacion = rot;

    const p = paletaActual();
    const color = obtenerColor();
    const esCarroceria = color === p.primario || color === p.primarioClaro
      || color === p.primarioOscuro || color === p.secundario;
    const textura = esCarroceria ? texBlindaje : undefined;

    n.dibujar = forma === 'caja' ? dibujarCaja(obtenerColor, textura) : dibujarCuna(obtenerColor, textura);
    return n;
  }

  const nodosEscape: NodoEscena[] = [];

  for (const lado of [-1, 1]) {
    agregarPieza(nodoTanque, `ponton_cuerpo_${lado}`, 'caja',
      [lado * 1.12, 0.46, -0.15], [1.02, 0.42, 3.4], () => paletaActual().primario);
    agregarPieza(nodoTanque, `ponton_punta_${lado}`, 'cuna',
      [lado * 1.12, 0.46, -2.35], [1.02, 0.42, 1.0], () => paletaActual().primarioClaro);
    agregarPieza(nodoTanque, `ponton_faldon_${lado}`, 'caja',
      [lado * 1.68, 0.40, -0.25], [0.16, 0.30, 3.1], () => paletaActual().primarioOscuro);
    agregarPieza(nodoTanque, `ponton_riel_${lado}`, 'caja',
      [lado * 1.77, 0.46, -0.25], [0.05, 0.07, 2.4], () => paletaActual().acento);
    agregarPieza(nodoTanque, `ponton_placa_${lado}`, 'caja',
      [lado * 1.10, 0.70, -0.35], [0.70, 0.06, 2.0], () => paletaActual().secundario);
    agregarPieza(nodoTanque, `faro_${lado}`, 'caja',
      [lado * 1.12, 0.31, -2.84], [0.38, 0.08, 0.08], () => paletaActual().neon);

    for (const zPod of [-1.25, 0.90]) {
      agregarPieza(nodoTanque, `hover_pod_${lado}_${zPod}`, 'caja',
        [lado * 1.12, 0.19, zPod], [0.76, 0.14, 0.95], () => paletaActual().secundario);
      agregarPieza(nodoTanque, `hover_glow_${lado}_${zPod}`, 'caja',
        [lado * 1.12, 0.11, zPod], [0.52, 0.04, 0.65], () => paletaActual().neon);
    }

    const escape = agregarPieza(nodoTanque, `escape_${lado}`, 'caja',
      [lado * 0.70, 0.76, 2.18], [0.62, 0.26, 0.10], () => paletaActual().propulsor);
    nodosEscape.push(escape);
  }

  agregarPieza(nodoTanque, 'casco_central', 'caja',
    [0, 0.42, 0.20], [1.32, 0.36, 3.2], () => paletaActual().primarioOscuro);
  agregarPieza(nodoTanque, 'nariz_central', 'cuna',
    [0, 0.40, -1.70], [1.04, 0.30, 0.65], () => paletaActual().secundario);
  agregarPieza(nodoTanque, 'glacis_central', 'cuna',
    [0, 0.80, -0.45], [1.26, 0.42, 2.05], () => paletaActual().primarioClaro);
  agregarPieza(nodoTanque, 'motor_trasero', 'caja',
    [0, 0.74, 1.55], [2.25, 0.54, 1.22], () => paletaActual().primarioOscuro);
  agregarPieza(nodoTanque, 'motor_tapa', 'caja',
    [0, 1.03, 1.60], [1.65, 0.08, 0.95], () => paletaActual().secundario);

  // Torreta
  const nodoTorreta = nodoTanque.agregarHijo(new NodoEscena('torreta'));
  nodoTorreta.posicion = [0, 1.16, 0.52];

  agregarPieza(nodoTorreta, 'torreta_base', 'caja',
    [0, 0, 0], [1.35, 0.42, 1.45], () => paletaActual().secundario);
  agregarPieza(nodoTorreta, 'torreta_frente', 'cuna',
    [0, -0.02, -1.00], [1.05, 0.38, 0.56], () => paletaActual().primario);
  agregarPieza(nodoTorreta, 'torreta_cupula', 'caja',
    [0.20, 0.27, 0.16], [0.60, 0.14, 0.60], () => paletaActual().primarioClaro);

  for (const lado of [-1, 1]) {
    agregarPieza(nodoTorreta, `torreta_pod_${lado}`, 'caja',
      [lado * 0.82, 0.02, 0.12], [0.30, 0.32, 1.08], () => paletaActual().primario);
  }
  agregarPieza(nodoTorreta, 'torreta_optica', 'caja',
    [-0.82, 0.04, -0.44], [0.16, 0.14, 0.08], () => paletaActual().neon);

  // Cañón + emisor láser coaxial
  const nodoCanon = nodoTorreta.agregarHijo(new NodoEscena('canon'));
  nodoCanon.posicion = [0, 0.02, -0.92];

  agregarPieza(nodoCanon, 'canon_base', 'caja',
    [0, 0, -0.45], [0.34, 0.30, 0.90], () => paletaActual().secundario);
  agregarPieza(nodoCanon, 'canon_tubo', 'caja',
    [0, 0, -1.70], [0.18, 0.18, 2.40], () => [0.12, 0.13, 0.15, 1.0]);
  agregarPieza(nodoCanon, 'canon_boca', 'caja',
    [0, 0, -2.90], [0.26, 0.24, 0.22], () => paletaActual().acento);
  agregarPieza(nodoCanon, 'canon_coaxial', 'caja',
    [0.22, -0.02, -1.15], [0.07, 0.07, 1.45], () => [0.18, 0.19, 0.22, 1.0]);

  const nodoPuntaLaser = nodoCanon.agregarHijo(new NodoEscena('punta_laser'));
  nodoPuntaLaser.posicion = [0.22, -0.02, -1.90];
  agregarPieza(nodoPuntaLaser, 'laser_lente', 'caja',
    [0, 0, 0], [0.08, 0.08, 0.06], () => paletaActual().neon);

  const laser = crearSistemaLaser(raiz, dibujarCaja, dibujarEsfera);

  for (let i = 0; i < 3; i++) {
    agregarPieza(nodoCanon, `barra_canon_${i}`, 'caja',
      [0, 0.16, -0.75 - i * 0.48], [0.10, 0.06, 0.34],
      () => (i < nivelFuerza ? COLORES_FUERZA_ACTIVA[i] : COLOR_FUERZA_APAGADA));
  }

  const nodoPuntaCanon = nodoCanon.agregarHijo(new NodoEscena('punta_canon'));
  nodoPuntaCanon.posicion = [0, 0, -3.05 - RADIO_BALA];

  const mallaBalaReposo = nodoPuntaCanon.agregarHijo(new NodoEscena('bala_reposo'));
  mallaBalaReposo.escala = [RADIO_BALA, RADIO_BALA, RADIO_BALA];
  mallaBalaReposo.dibujar = dibujarEsfera(() => paletaActual().neon);

  // ─── Sistema de Partículas (4 Familias con Billboards Esféricos) ─────
  const sistemaParticulas = new SistemaParticulas(gl);

  // FAMILIA 1: Ráfagas balísticas y de impulso (explosiones + fogonazo de disparo)
  const emisorExplosionNucleo = sistemaParticulas.agregarEmisor(
    new EmisorParticulas({
      nombre: 'explosion_nucleo',
      maxParticulas: 80,
      tasaEmision: 0,
      forma: 'esfera',
      radioForma: 0.4,
      vidaMin: 0.35,
      vidaMax: 0.65,
      velocidadMin: 1.5,
      velocidadMax: 5.5,
      dispersion: Math.PI,
      gravedad: 1.5,
      arrastre: 2.5,
      tamanoInicio: 1.2,
      tamanoFin: 3.6,
      curvaTamano: easeOutCubic,
      colorInicio: [1.0, 0.92, 0.35, 1.0],
      colorFin: [1.0, 0.12, 0.35, 0.0],
      curvaAlfa: linear,
      sprite: 'chispa',
      aditivo: true,
    }),
  );

  const emisorExplosionChispas = sistemaParticulas.agregarEmisor(
    new EmisorParticulas({
      nombre: 'explosion_chispas',
      maxParticulas: 260,
      tasaEmision: 0,
      forma: 'esfera',
      radioForma: 0.3,
      vidaMin: 0.55,
      vidaMax: 1.15,
      velocidadMin: 6.0,
      velocidadMax: 18.0,
      dispersion: Math.PI,
      gravedad: -18.0,
      arrastre: 1.2,
      tamanoInicio: 0.42,
      tamanoFin: 0.05,
      curvaTamano: easeOutCubic,
      colorInicio: [0.0, 0.96, 1.0, 1.0],
      colorFin: [1.0, 0.35, 0.08, 0.0],
      curvaAlfa: linear,
      sprite: 'chispa',
      aditivo: true,
    }),
  );

  // FAMILIA 2: Estelas y movimiento anclado (estela del proyectil + propulsores del tanque)
  const emisorEstelaBala = sistemaParticulas.agregarEmisor(
    new EmisorParticulas({
      nombre: 'estela_proyectil',
      maxParticulas: 220,
      tasaEmision: 190,
      activa: false,
      interpolarMovimiento: true,
      forma: 'esfera',
      radioForma: 0.12,
      vidaMin: 0.5,
      vidaMax: 0.9,
      velocidadMin: 0.3,
      velocidadMax: 1.4,
      dispersion: Math.PI,
      gravedad: 0.8,
      arrastre: 2.0,
      tamanoInicio: 0.95,
      tamanoFin: 0.1,
      curvaTamano: easeOutCubic,
      colorInicio: [0.0, 0.94, 1.0, 0.95],
      colorFin: [1.0, 0.12, 0.55, 0.0],
      curvaAlfa: linear,
      sprite: 'chispa',
      aditivo: true,
    }),
  );

  const emisoresPropulsor = nodosEscape.map((_, idx) =>
    sistemaParticulas.agregarEmisor(
      new EmisorParticulas({
        nombre: `propulsor_tanque_${idx}`,
        maxParticulas: 220,
        tasaEmision: 24,
        activa: true,
        interpolarMovimiento: true,
        forma: 'esfera',
        radioForma: 0.16,
        vidaMin: 0.25,
        vidaMax: 0.55,
        velocidadMin: 4.0,
        velocidadMax: 8.0,
        dispersion: 0.22,
        gravedad: 0.5,
        arrastre: 3.0,
        tamanoInicio: 0.8,
        tamanoFin: 0.1,
        curvaTamano: easeOutCubic,
        colorInicio: [1.0, 0.55, 0.12, 0.9],
        colorFin: [0.95, 0.15, 0.08, 0.0],
        curvaAlfa: linear,
        sprite: 'chispa',
        aditivo: true,
      }),
    ),
  );

  // FAMILIA 3: Clima ambiental y continuo (lluvia neón en el mapa, toggle con P)
  const emisorLluvia = sistemaParticulas.agregarEmisor(
    new EmisorParticulas({
      nombre: 'clima_lluvia_neon',
      maxParticulas: 800,
      tasaEmision: 520,
      activa: true,
      forma: 'caja',
      extensionCaja: [20, 1, 20],
      vidaMin: 1.0,
      vidaMax: 1.45,
      velocidadMin: 22.0,
      velocidadMax: 28.0,
      direccionBase: [0.08, -1.0, 0.04],
      dispersion: 0.04,
      rotacionInicialMin: -0.08,
      rotacionInicialMax: -0.08,
      velocidadAngularMin: 0,
      velocidadAngularMax: 0,
      gravedad: -6.0,
      tamanoInicio: 1.1,
      tamanoFin: 1.1,
      curvaTamano: linear,
      colorInicio: [0.35, 0.92, 1.0, 0.65],
      colorFin: [0.45, 0.75, 1.0, 0.35],
      curvaAlfa: linear,
      sprite: 'gota',
      aditivo: false,
    }),
  );

  // FAMILIA 4: Enjambres y campos atractores (vórtice de energía/nanobots en espiral, tecla B)
  const posVorticeAtractor = vec3.fromValues(0, 3.2, -2);
  const emisorVortice = sistemaParticulas.agregarEmisor(
    new EmisorParticulas({
      nombre: 'enjambre_vortice_atractor',
      maxParticulas: 160,
      tasaEmision: 65,
      activa: true,
      forma: 'anillo',
      radioForma: 3.4,
      vidaMin: 1.4,
      vidaMax: 2.2,
      velocidadMin: 0.4,
      velocidadMax: 1.2,
      dispersion: Math.PI,
      arrastre: 2.5,
      atractor: {
        activo: true,
        // La radial debe superar la fuerza centrífuga de la órbita; si no, la espiral se abre
        fuerzaRadial: 16.0,
        fuerzaTangencial: 6.0,
      },
      tamanoInicio: 0.22,
      tamanoFin: 0.55,
      curvaTamano: easeOutBack,
      colorInicio: [0.98, 0.92, 0.06, 0.95],
      colorFin: [0.0, 0.94, 1.0, 0.0],
      curvaAlfa: linear,
      sprite: 'orbe',
      aditivo: true,
    }),
  );
  vec3.copy(emisorVortice.posicion, posVorticeAtractor);

  function detonarExplosion(lugar: ReadonlyVec3, intensidad = 1) {
    emisorExplosionNucleo.emitirRafaga(Math.round(18 * intensidad), lugar);
    emisorExplosionChispas.emitirRafaga(Math.round(55 * intensidad), lugar);
  }

  // ─── Skybox ─────────────────────────────────────────────────────────
  const TAMANO_SKYBOX = 800;
  const nodoSkybox = new NodoEscena('skybox');
  nodoSkybox.escala = [TAMANO_SKYBOX, TAMANO_SKYBOX, TAMANO_SKYBOX];
  nodoSkybox.dibujar = (matrizMundo: mat4) => {
    ff.setModelMatrix(matrizMundo);
    ff.setColor(BLANCO);
    gl.bindVertexArray(vaoCaja);
    usarTextura(gl, texCieloLados);
    ff.drawElements(gl.TRIANGLES, 24, gl.UNSIGNED_SHORT, 0);
    usarTextura(gl, texCieloArriba);
    ff.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 24 * 2);
  };

  // ─── Billboards cilíndricos ─────────────────────────────────────────
  const raizBillboards = new NodoEscena('raiz_billboards');

  interface Billboard {
    nodo: NodoEscena;
    x: number;
    z: number;
    distancia2: number;
  }
  const billboards: Billboard[] = [];

  const TIPOS_BILLBOARD = {
    palmera: { ancho: 4.4, alto: 8.8, textura: texPalmera },
    arbusto: { ancho: 2.6, alto: 1.95, textura: texArbusto },
  };

  const configuracionBillboards: { x: number; z: number; tipo: keyof typeof TIPOS_BILLBOARD }[] = [
    { x: -33, z: -33, tipo: 'palmera' }, { x: 33, z: -33, tipo: 'palmera' },
    { x: -33, z: 33, tipo: 'palmera' },  { x: 33, z: 33, tipo: 'palmera' },
    { x: -35, z: 0, tipo: 'palmera' },   { x: 35, z: 6, tipo: 'palmera' },
    { x: 0, z: -35, tipo: 'palmera' },   { x: -9, z: 33, tipo: 'palmera' },
    { x: 10, z: 34, tipo: 'palmera' },
    { x: -27, z: 12, tipo: 'palmera' }, { x: 28, z: -6, tipo: 'palmera' },
    { x: -6, z: -27, tipo: 'palmera' },
    { x: -15, z: 8, tipo: 'arbusto' },   { x: 15, z: 2, tipo: 'arbusto' },
    { x: -6, z: -11, tipo: 'arbusto' },  { x: 25, z: -14, tipo: 'arbusto' },
    { x: -24, z: -12, tipo: 'arbusto' }, { x: -13, z: 25.5, tipo: 'arbusto' },
    { x: 21, z: 24, tipo: 'arbusto' },   { x: 5, z: -12, tipo: 'arbusto' },
  ];

  configuracionBillboards.forEach((cfg, idx) => {
    const tipo = TIPOS_BILLBOARD[cfg.tipo];
    const nodo = raizBillboards.agregarHijo(new NodoEscena(`billboard_${cfg.tipo}_${idx}`));
    nodo.posicion = [cfg.x, tipo.alto / 2, cfg.z];
    nodo.escala = [tipo.ancho, tipo.alto, 1];
    nodo.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => BLANCO, tipo.textura);
    billboards.push({ nodo, x: cfg.x, z: cfg.z, distancia2: 0 });
  });

  function orientarBillboards(camara: vec3) {
    for (const b of billboards) {
      const dx = camara[0] - b.x;
      const dz = camara[2] - b.z;
      b.nodo.rotacion[1] = Math.atan2(dx, dz);
      b.distancia2 = dx * dx + dz * dz;
    }
    billboards.sort((a, b) => b.distancia2 - a.distancia2);
    raizBillboards.actualizarMatrices();
  }

  // ─── Árbol de Interfaz 2D (Cámara Ortográfica) ──────────────────────
  const raizHUD = new NodoEscena('raiz_hud');

  const nodoMira = raizHUD.agregarHijo(new NodoEscena('mira_crosshair'));
  const COLOR_MIRA_CRUZ: ColorRGBA = [0.0, 0.94, 1.0, 0.95];
  const COLOR_MIRA_CORCHETE: ColorRGBA = [0.98, 0.92, 0.06, 0.9];

  const partesCruz: { pos: [number, number, number]; esc: [number, number, number] }[] = [
    { pos: [0,  12, 0], esc: [2, 10, 1] },
    { pos: [0, -12, 0], esc: [2, 10, 1] },
    { pos: [-12, 0, 0], esc: [10, 2, 1] },
    { pos: [ 12, 0, 0], esc: [10, 2, 1] },
    { pos: [  0, 0, 0], esc: [3,  3, 1] },
  ];
  partesCruz.forEach((p, i) => {
    const n = nodoMira.agregarHijo(new NodoEscena(`mira_cruz_${i}`));
    n.posicion = p.pos;
    n.escala = p.esc;
    n.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => COLOR_MIRA_CRUZ);
  });

  const partesCorchete: { pos: [number, number, number]; esc: [number, number, number] }[] = [
    { pos: [-34,   0, 0], esc: [2, 34, 1] },
    { pos: [-29,  16, 0], esc: [10, 2, 1] },
    { pos: [-29, -16, 0], esc: [10, 2, 1] },
    { pos: [ 34,   0, 0], esc: [2, 34, 1] },
    { pos: [ 29,  16, 0], esc: [10, 2, 1] },
    { pos: [ 29, -16, 0], esc: [10, 2, 1] },
  ];
  partesCorchete.forEach((p, i) => {
    const n = nodoMira.agregarHijo(new NodoEscena(`mira_corchete_${i}`));
    n.posicion = p.pos;
    n.escala = p.esc;
    n.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => COLOR_MIRA_CORCHETE);
  });

  const nodoFuerzaHUD = raizHUD.agregarHijo(new NodoEscena('hud_potencia'));

  const hudPanelFondo = nodoFuerzaHUD.agregarHijo(new NodoEscena('hud_potencia_fondo'));
  hudPanelFondo.escala = [176, 66, 1];
  hudPanelFondo.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => [0.04, 0.05, 0.11, 0.72]);

  const hudBordeSup = nodoFuerzaHUD.agregarHijo(new NodoEscena('hud_potencia_borde_sup'));
  hudBordeSup.posicion = [0, 32, 0];
  hudBordeSup.escala = [176, 2, 1];
  hudBordeSup.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => [0.0, 0.94, 1.0, 0.95]);

  const hudBordeInf = nodoFuerzaHUD.agregarHijo(new NodoEscena('hud_potencia_borde_inf'));
  hudBordeInf.posicion = [0, -32, 0];
  hudBordeInf.escala = [176, 2, 1];
  hudBordeInf.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => [0.0, 0.94, 1.0, 0.95]);

  const hudAcentoIzq = nodoFuerzaHUD.agregarHijo(new NodoEscena('hud_potencia_acento_izq'));
  hudAcentoIzq.posicion = [-86, 0, 0];
  hudAcentoIzq.escala = [4, 66, 1];
  hudAcentoIzq.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => [0.98, 0.92, 0.06, 0.95]);

  const alturasBarrasHUD = [20, 31, 42];
  const xBarrasHUD = [-42, 4, 50];
  for (let i = 0; i < 3; i++) {
    const h = alturasBarrasHUD[i];
    const barraHUD = nodoFuerzaHUD.agregarHijo(new NodoEscena(`hud_barra_potencia_${i}`));
    barraHUD.posicion = [xBarrasHUD[i], -21 + h / 2, 0];
    barraHUD.escala = [36, h, 1];
    barraHUD.dibujar = crearDibujador(
      vaoQuad,
      quadGeom.indices.length,
      () => (i < nivelFuerza ? COLORES_FUERZA_ACTIVA[i] : COLOR_FUERZA_APAGADA),
    );
  }

  const MARGEN_HUD = 20;
  const SEPARACION_HUD = 12;
  const ANCHO_MINIMO_HUD = 940;
  const RELLENO_HUD = 10;
  const ANCHO_ACENTO_HUD = 4;
  const COLOR_PANEL_HUD: ColorRGBA = [0.04, 0.05, 0.11, 0.72];

  function crearEtiquetaHUD(nombre: string, escala: number, colorTexto: ColorRGBA, colorAcento: ColorRGBA) {
    const nodo = raizHUD.agregarHijo(new NodoEscena(nombre));

    const fondo = nodo.agregarHijo(new NodoEscena(`${nombre}_fondo`));
    fondo.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => COLOR_PANEL_HUD);
    const acento = nodo.agregarHijo(new NodoEscena(`${nombre}_acento`));
    acento.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => colorAcento);
    const lineaInferior = nodo.agregarHijo(new NodoEscena(`${nombre}_linea`));
    lineaInferior.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, () => colorAcento);

    const texto = crearTextoHUD(gl, ff, texFuente, escala, () => colorTexto);
    const nodoTexto = nodo.agregarHijo(new NodoEscena(`${nombre}_texto`));
    nodoTexto.posicion = [ANCHO_ACENTO_HUD + RELLENO_HUD, -RELLENO_HUD, 0];
    nodoTexto.dibujar = texto.dibujar;

    let ancho = 0;
    let alto = 0;

    function actualizar(contenido: string) {
      texto.setTexto(contenido);
      ancho = ANCHO_ACENTO_HUD + texto.ancho + 2 * RELLENO_HUD;
      alto = texto.alto + 2 * RELLENO_HUD;
      fondo.posicion = [ancho / 2, -alto / 2, 0];
      fondo.escala = [ancho, alto, 1];
      acento.posicion = [ANCHO_ACENTO_HUD / 2, -alto / 2, 0];
      acento.escala = [ANCHO_ACENTO_HUD, alto, 1];
      lineaInferior.posicion = [ancho / 2, -alto + 1, 0];
      lineaInferior.escala = [ancho, 2, 1];
    }

    return {
      nodo,
      actualizar,
      setEscala: (e: number) => texto.setEscala(e),
      get ancho() { return ancho; },
      get alto() { return alto; },
    };
  }

  const COLOR_CIAN_HUD: ColorRGBA = [0.0, 0.94, 1.0, 1.0];
  const COLOR_AMARILLO_HUD: ColorRGBA = [0.98, 0.92, 0.06, 1.0];
  const COLOR_MAGENTA_HUD: ColorRGBA = [1.0, 0.1, 0.55, 1.0];

  const etiquetaCamara = crearEtiquetaHUD('hud_camara', 2, COLOR_CIAN_HUD, COLOR_CIAN_HUD);
  const etiquetaPuntaje = crearEtiquetaHUD('hud_puntaje', 3, COLOR_AMARILLO_HUD, COLOR_MAGENTA_HUD);
  const etiquetaFuerza = crearEtiquetaHUD('hud_fuerza', 2, COLOR_AMARILLO_HUD, COLOR_AMARILLO_HUD);

  // ─── Indicador de orientación (primera persona) ───
  // Vista superior del tanque: el cañón siempre apunta hacia arriba, que es hacia donde mira la
  // cámara, y el chasis gira debajo. La flecha del chasis muestra hacia dónde avanza W.
  const nodoOrientacion = raizHUD.agregarHijo(new NodoEscena('hud_orientacion'));
  const agregarBarraHUD = (
    padre: NodoEscena,
    pos: [number, number],
    tamano: [number, number],
    color: () => ColorRGBA,
    giro = 0,
  ) => {
    const n = padre.agregarHijo(new NodoEscena('hud_orientacion_barra'));
    n.posicion = [pos[0], pos[1], 0];
    n.escala = [tamano[0], tamano[1], 1];
    n.rotacion[2] = giro;
    n.dibujar = crearDibujador(vaoQuad, quadGeom.indices.length, color);
  };

  agregarBarraHUD(nodoOrientacion, [0, 0], [112, 112], () => COLOR_PANEL_HUD);
  const nodoChasisHUD = nodoOrientacion.agregarHijo(new NodoEscena('hud_orientacion_chasis'));
  agregarBarraHUD(nodoChasisHUD, [-15, 0], [6, 46], () => COLOR_CIAN_HUD); // orugas
  agregarBarraHUD(nodoChasisHUD, [15, 0], [6, 46], () => COLOR_CIAN_HUD);
  agregarBarraHUD(nodoChasisHUD, [0, 14], [24, 4], () => COLOR_CIAN_HUD);  // frente y parte trasera
  agregarBarraHUD(nodoChasisHUD, [0, -18], [24, 4], () => COLOR_CIAN_HUD);
  agregarBarraHUD(nodoChasisHUD, [-7, 37], [4, 22], () => COLOR_CIAN_HUD, -Math.PI / 4); // flecha
  agregarBarraHUD(nodoChasisHUD, [7, 37], [4, 22], () => COLOR_CIAN_HUD, Math.PI / 4);
  agregarBarraHUD(nodoOrientacion, [0, 0], [14, 14], () => COLOR_AMARILLO_HUD); // torreta y cañón
  agregarBarraHUD(nodoOrientacion, [0, 18], [4, 26], () => COLOR_AMARILLO_HUD);

  // ─── Matrices reutilizables ─────────────────────────────────────────
  const proj3D = mat4.create();
  const view3D = mat4.create();
  const projHUD = mat4.create();
  const viewHUD = mat4.create();

  // ─── Lógica del juego ───────────────────────────────────────────────
  function resolverColisionesTanque() {
    for (const obs of obstaculos) {
      if (!obs.activo) continue;
      const cajaTanque = crearAABB(
        [tanqueX, tanqueY + TANQUE_AABB_TAMANO[1] / 2, tanqueZ],
        TANQUE_AABB_TAMANO,
      );
      const [hayColision, empuje] = colisionAABB(cajaTanque, obs.caja);
      if (hayColision) {
        tanqueX += empuje[0];
        tanqueZ += empuje[2];
      }
    }
  }

  function sincronizarNodosTanque() {
    const hoverOffset = cayendo ? 0 : Math.sin(reloj * 3.0) * 0.05;

    nodoTanque.posicion[0] = tanqueX;
    nodoTanque.posicion[1] = tanqueY + hoverOffset;
    nodoTanque.posicion[2] = tanqueZ;
    nodoTanque.rotacion[1] = anguloCuerpo;

    nodoTorreta.rotacion[1] = anguloTorreta;
    nodoCanon.rotacion[0] = canonAngle * (Math.PI / 180);

    // Retroceso elástico (easeOutElastic) del cañón tras disparar
    const retroceso = tiempoRetrocesoCanon < 1
      ? (1 - easeOutElastic(tiempoRetrocesoCanon)) * 0.42
      : 0;
    nodoCanon.posicion[2] = -0.92 + retroceso;

    mallaBalaReposo.visible = balaDisponible && camaraActual !== 'PRIMERA_PERSONA';
    nodoBalaVuelo.visible = !balaDisponible;
  }

  function reiniciarJuego() {
    tanqueX = 0;
    tanqueY = 0;
    tanqueZ = 15;
    anguloCuerpo = 0;
    anguloTorreta = 0;
    canonAngle = 20;
    cayendo = false;
    velocidadY = 0;
    tiempoTurboManual = 0;
    intensidadTurbo = 0;
    progresoCentrado = 1;
    nivelFuerza = 1;
    balaDisponible = true;
    puntaje = 0;
    acumulador = 0;
    emisorEstelaBala.activa = false;

    for (const obj of datosObjetivos) {
      obj.vivo = true;
      obj.pos = [...obj.posBase];
      vec3.set(obj.vel, 0, 0, 0);
      obj.nodo.posicion = [...obj.posBase];
      obj.nodo.visible = true;
    }

    for (const obs of obstaculos) {
      obs.activo = true;
      obs.nodo.visible = true;
    }
  }

  function posicionBala(t: number, out: vec3) {
    out[0] = bala.p0[0] + bala.v0[0] * t;
    out[1] = bala.p0[1] + bala.v0[1] * t - 0.5 * GRAVEDAD * t * t;
    out[2] = bala.p0[2] + bala.v0[2] * t;
  }

  function disparar() {
    const m = nodoPuntaCanon.matrizMundo;
    mat4.getTranslation(bala.p0, m);

    const direccion = vec3.fromValues(-m[8], -m[9], -m[10]);
    vec3.normalize(direccion, direccion);
    vec3.scale(bala.v0, direccion, FUERZAS[nivelFuerza]);

    bala.t = 0;
    vec3.copy(bala.pos, bala.p0);
    vec3.copy(bala.velActual, bala.v0);
    acumulador = 0;
    balaDisponible = false;
    tiempoRetrocesoCanon = 0;

    // Fogonazo balístico en la boca del cañón + preparar la estela del proyectil.
    // En primera persona la cámara está justo en la boca: el fogonazo taparía toda la pantalla.
    const colorNeon = paletaActual().neon;
    if (camaraActual !== 'PRIMERA_PERSONA') {
      emisorExplosionNucleo.emitirRafaga(8, bala.p0);
      emisorExplosionChispas.emitirRafaga(18, bala.p0);
    }
    emisorEstelaBala.colorOverrideInicio = colorNeon;
    emisorEstelaBala.reubicar(bala.p0);
  }

  function actualizarBala(dt: number) {
    if (balaDisponible) {
      emisorEstelaBala.activa = false;
      return;
    }
    acumulador += dt;
    while (acumulador >= PASO_FISICA && !balaDisponible) {
      acumulador -= PASO_FISICA;
      bala.t += PASO_FISICA;
      posicionBala(bala.t, bala.pos);
      vec3.set(
        bala.velActual,
        bala.v0[0],
        bala.v0[1] - GRAVEDAD * bala.t,
        bala.v0[2],
      );

      // 1. Impacto contra drones objetivo
      for (const obj of datosObjetivos) {
        if (!obj.vivo) continue;
        const d2 = vec3.squaredDistance(bala.pos, obj.pos);
        const sumaRadios = RADIO_BALA + RADIO_OBJETIVO;
        if (d2 <= sumaRadios * sumaRadios) {
          obj.vivo = false;
          obj.nodo.visible = false;
          puntaje += 100;
          tiempoPopPuntaje = 0;
          detonarExplosion(obj.pos, 1.35);
          balaDisponible = true;
          break;
        }
      }

      // 2. Impacto contra obstáculos 3D
      if (!balaDisponible) {
        for (const obs of obstaculos) {
          if (!obs.activo) continue;
          if (colisionEsferaAABB(bala.pos, RADIO_BALA, obs.caja)) {
            if (obs.destructible) {
              obs.activo = false;
              obs.nodo.visible = false;
              puntaje += 50;
              tiempoPopPuntaje = 0;
              detonarExplosion(obs.centro, 1.1);
            } else {
              detonarExplosion(bala.pos, 0.55);
            }
            balaDisponible = true;
            break;
          }
        }
      }

      // 3. Impacto contra el suelo o caída fuera del terreno
      const sobreTerreno =
        Math.abs(bala.pos[0]) <= MITAD_TERRENO && Math.abs(bala.pos[2]) <= MITAD_TERRENO;

      if (!balaDisponible && ((sobreTerreno && bala.pos[1] - RADIO_BALA <= 0) || bala.pos[1] < -20)) {
        if (sobreTerreno) detonarExplosion(bala.pos, 0.5);
        balaDisponible = true;
      }
    }

    nodoBalaVuelo.posicion[0] = bala.pos[0];
    nodoBalaVuelo.posicion[1] = bala.pos[1];
    nodoBalaVuelo.posicion[2] = bala.pos[2];
    vec3.copy(emisorEstelaBala.posicion, bala.pos);
    // En primera persona la estela empieza cuando la bala ya se alejó de la cámara
    const lejosDeCamara = camaraActual !== 'PRIMERA_PERSONA'
      || vec3.distance(bala.pos, bala.p0) > DISTANCIA_MIN_ESTELA;
    emisorEstelaBala.activa = !balaDisponible && lejosDeCamara;
  }

  iniciarControles();
  iniciarMusica('./audio/arasaka.mp3', 0.35);

  // Centrado de la torreta (tecla X): vuelve al frente del chasis con una curva suave
  const DURACION_CENTRADO = 0.45;
  let progresoCentrado = 1; // 0..1; en 1 no hay centrado en curso
  let anguloTorretaInicial = 0;

  // ─── Ciclo principal ────────────────────────────────────────────────
  let ultimo = performance.now();

  function loop(ahora: number) {
    const dt = Math.min((ahora - ultimo) / 1000, 0.1);
    ultimo = ahora;
    reloj += dt;

    if (tiempoRetrocesoCanon < 1) tiempoRetrocesoCanon = Math.min(1, tiempoRetrocesoCanon + dt / 0.45);
    if (tiempoPopPuntaje < 1) tiempoPopPuntaje = Math.min(1, tiempoPopPuntaje + dt / 0.4);
    if (tiempoTurboManual > 0) tiempoTurboManual = Math.max(0, tiempoTurboManual - dt);
    const objetivoTurbo = tiempoTurboManual > 0 ? 1 : 0;
    intensidadTurbo += (objetivoTurbo - intensidadTurbo) * Math.min(1, dt * 8);

    if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // ─── Controles del tanque ───
    const VEL_AVANCE = 14;
    const VEL_TURBO = 24;
    const VEL_GIRO_CUERPO = 1.8;
    const VEL_GIRO_TORRETA = 2.0;
    const VEL_ELEVACION = 75;
    let encendidoTurbo = false; // true solo en el cuadro en que se presiona T
    const enMovimiento = !cayendo && (teclado.W || teclado.S || teclado.A || teclado.D);

    if (!cayendo) {
      if (teclado.A) anguloCuerpo += VEL_GIRO_CUERPO * dt;
      if (teclado.D) anguloCuerpo -= VEL_GIRO_CUERPO * dt;

      const dirX = -Math.sin(anguloCuerpo);
      const dirZ = -Math.cos(anguloCuerpo);

      // El turbo solo empuja hacia adelante
      let velocidad = 0;
      if (teclado.W) velocidad += VEL_AVANCE + (VEL_TURBO - VEL_AVANCE) * intensidadTurbo;
      if (teclado.S) velocidad -= VEL_AVANCE;

      // Se avanza en pasos de 0.5 como máximo, revisando choques en cada uno: si un cuadro tarda
      // mucho, el tanque no puede saltar al otro lado de un muro
      const distancia = velocidad * dt;
      const pasos = Math.max(1, Math.ceil(Math.abs(distancia) / 0.5));
      for (let i = 0; i < pasos; i++) {
        tanqueX += (dirX * distancia) / pasos;
        tanqueZ += (dirZ * distancia) / pasos;
        resolverColisionesTanque();
      }

      if (Math.abs(tanqueX) > MITAD_TERRENO || Math.abs(tanqueZ) > MITAD_TERRENO) {
        cayendo = true;
        velocidadY = 0;
      }
    } else {
      velocidadY -= GRAVEDAD * 2 * dt;
      tanqueY += velocidadY * dt;
      if (tanqueY < -18) {
        reiniciarJuego();
      }
    }

    if (teclado.Izquierda) anguloTorreta += VEL_GIRO_TORRETA * dt;
    if (teclado.Derecha) anguloTorreta -= VEL_GIRO_TORRETA * dt;

    if (sePresiono('KeyX')) {
      // Ángulo equivalente entre -180° y 180°, para volver por el camino más corto
      anguloTorretaInicial = Math.atan2(Math.sin(anguloTorreta), Math.cos(anguloTorreta));
      progresoCentrado = 0;
    }
    if (teclado.Izquierda || teclado.Derecha) progresoCentrado = 1; // las flechas mandan
    if (progresoCentrado < 1) {
      progresoCentrado = Math.min(1, progresoCentrado + dt / DURACION_CENTRADO);
      anguloTorreta = interpolarNumero(anguloTorretaInicial, 0, progresoCentrado, easeInOutCubic);
    }

    if (teclado.Arriba) canonAngle += VEL_ELEVACION * dt;
    if (teclado.Abajo) canonAngle -= VEL_ELEVACION * dt;
    canonAngle = Math.max(5, Math.min(85, canonAngle));

    if (sePresiono('Digit1')) nivelFuerza = 1;
    if (sePresiono('Digit2')) nivelFuerza = 2;
    if (sePresiono('Digit3')) nivelFuerza = 3;
    if (sePresiono('KeyF')) nivelFuerza = (nivelFuerza % 3) + 1;
    if (sePresiono('KeyC')) camaraActual = siguienteCamara(camaraActual);
    if (sePresiono('KeyV')) indicePaleta = (indicePaleta + 1) % PALETAS_TANQUE.length;
    if (sePresiono('KeyL')) laser.alternar();
    if (sePresiono('KeyM')) alternarMusica();
    if (sePresiono('KeyR')) reiniciarJuego();

    // ─── Teclas de prueba para la Fase 3 (Partículas e IA) ───
    // G: Detonar ráfaga balística delante del tanque (Familia 1)
    if (sePresiono('KeyG')) {
      const fx = tanqueX - Math.sin(anguloCuerpo) * 10;
      const fz = tanqueZ - Math.cos(anguloCuerpo) * 10;
      detonarExplosion([fx, Math.max(1.5, tanqueY + 2.2), fz], 1.25);
    }
    // T: Turbo: más velocidad y llamas más grandes en los propulsores (Familia 2)
    if (sePresiono('KeyT') && !cayendo) {
      tiempoTurboManual = 1.6;
      encendidoTurbo = true;
    }
    // P: Alternar clima ambiental de lluvia neón (Familia 3)
    if (sePresiono('KeyP')) {
      emisorLluvia.activa = !emisorLluvia.activa;
    }
    // B: Invocar vórtice atractor frente al tanque (Familia 4)
    if (sePresiono('KeyB')) {
      const vx = tanqueX - Math.sin(anguloCuerpo) * 12;
      const vz = tanqueZ - Math.cos(anguloCuerpo) * 12;
      vec3.set(emisorVortice.posicion, vx, Math.max(2.5, tanqueY + 3.0), vz);
      emisorVortice.emitirRafaga(35);
    }
    // I: Alternar Steering Behaviors cinemáticos en los drones (Extra 2)
    if (sePresiono('KeyI')) {
      iaDronesActiva = !iaDronesActiva;
    }

    vec3.set(posTanqueVec, tanqueX, tanqueY, tanqueZ);
    actualizarSteeringDrones(
      datosObjetivos,
      {
        posTanque: posTanqueVec,
        posBala: bala.pos,
        velBala: bala.velActual,
        balaActiva: !balaDisponible,
        radioDron: RADIO_OBJETIVO,
        limiteArena: MITAD_TERRENO,
        obstaculos,
        iaActiva: iaDronesActiva,
        reloj,
      },
      dt,
    );

    sincronizarNodosTanque();
    raiz.actualizarMatrices();

    if (sePresiono('Space') && balaDisponible && !cayendo) {
      disparar();
      sincronizarNodosTanque();
      raiz.actualizarMatrices();
    }

    actualizarBala(dt);
    if (!balaDisponible) nodoBalaVuelo.actualizarMatrices();

    // Sincronizar emisores anclados al tanque y al clima
    // Tres niveles: quieto (18/s), en movimiento (85/s) y turbo (hasta 260/s, con el color neón)
    const turboActivo = tiempoTurboManual > 0;
    const tasaBase = enMovimiento ? 85 : 18;
    const colorProp = turboActivo ? paletaActual().neon : paletaActual().propulsor;
    vec3.set(direccionEscape, Math.sin(anguloCuerpo), 0, Math.cos(anguloCuerpo)); // hacia atrás
    nodosEscape.forEach((nodoEsc, idx) => {
      const em = emisoresPropulsor[idx];
      mat4.getTranslation(em.posicion, nodoEsc.matrizMundo);
      em.tasaEmision = tasaBase + (260 - tasaBase) * intensidadTurbo;
      em.escalaVelocidad = 1 + 1.6 * intensidadTurbo;
      em.escalaTamano = 1 + 0.9 * intensidadTurbo;
      em.colorOverrideInicio = colorProp;
      em.direccionOverride = direccionEscape;
      if (encendidoTurbo) em.emitirRafaga(25); // golpe de encendido
    });
    // La nube va un poco por delante del tanque, que es hacia donde mira la cámara
    vec3.set(
      emisorLluvia.posicion,
      tanqueX - direccionEscape[0] * 8,
      Math.max(22, tanqueY + 24),
      tanqueZ - direccionEscape[2] * 8,
    );

    sistemaParticulas.actualizar(dt);

    laser.actualizar({
      matrizPuntaCanon: nodoPuntaCanon.matrizMundo,
      matrizPuntaLaser: nodoPuntaLaser.matrizMundo,
      fuerza: FUERZAS[nivelFuerza],
      gravedad: GRAVEDAD,
      radioBala: RADIO_BALA,
      radioObjetivo: RADIO_OBJETIVO,
      mitadTerreno: MITAD_TERRENO,
      objetivos: datosObjetivos,
      obstaculos,
      colorBase: paletaActual().neon,
      reloj,
      visible: !cayendo,
      primeraPersona: camaraActual === 'PRIMERA_PERSONA',
    });

    // ─── PASADA 1: Escena 3D ───
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    const aspect = canvas.width / canvas.height;
    // El turbo abre un poco el campo de visión para dar sensación de velocidad
    const fov = Math.PI / 4 + (camaraActual === 'CENITAL' ? 0 : 0.16 * intensidadTurbo);
    mat4.perspective(proj3D, fov, aspect, 0.1, 1000.0);
    ff.setProjectionMatrix(proj3D);

    calcularVistaCamara(
      camaraActual,
      { x: tanqueX, y: tanqueY, z: tanqueZ, anguloCuerpo },
      nodoPuntaCanon.matrizMundo,
      view3D,
      posCamara,
      dt,
    );
    ff.setViewMatrix(view3D);

    // ─── PASADA 0: Skybox ───
    nodoSkybox.posicion = [posCamara[0], posCamara[1], posCamara[2]];
    nodoSkybox.actualizarMatrices();
    gl.depthMask(false);
    nodoSkybox.renderizar();
    gl.depthMask(true);

    raiz.renderizar();

    // ─── PASADA 1b: Transparencias (palmeras cilíndricas + partículas esféricas) ───
    // Se dibujan juntas de lejos a cerca: antes de cada palmera van las partículas que quedan
    // detrás de ella, y al final las que están delante de todas.
    orientarBillboards(posCamara);
    sistemaParticulas.preparar(gl, view3D, posCamara);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const b of billboards) {
      sistemaParticulas.dibujarMasLejanas(gl, ff, b.distancia2);
      b.nodo.renderizar();
    }
    sistemaParticulas.dibujarMasLejanas(gl, ff, -1);
    gl.depthMask(true);

    // ─── PASADA 2: Interfaz 2D (Cámara Ortográfica) ───
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    mat4.ortho(projHUD, 0, canvas.width, 0, canvas.height, -1, 1);
    mat4.identity(viewHUD);
    ff.setProjectionMatrix(projHUD);
    ff.setViewMatrix(viewHUD);

    const enPrimeraPersona = camaraActual === 'PRIMERA_PERSONA';

    nodoMira.visible = enPrimeraPersona;
    nodoMira.posicion[0] = canvas.width / 2;
    nodoMira.posicion[1] = canvas.height / 2;

    const escalaHUD = canvas.width < ANCHO_MINIMO_HUD ? 1 : 2;
    const superiorHUD = canvas.height - MARGEN_HUD;

    etiquetaCamara.setEscala(escalaHUD);
    etiquetaCamara.actualizar(NOMBRE_CAMARA[camaraActual]);
    etiquetaFuerza.setEscala(escalaHUD);
    etiquetaFuerza.actualizar(`FUERZA ${nivelFuerza}/3`);

    etiquetaCamara.nodo.posicion[0] = MARGEN_HUD;
    etiquetaCamara.nodo.posicion[1] = superiorHUD;

    etiquetaFuerza.nodo.posicion[0] = canvas.width - MARGEN_HUD - etiquetaFuerza.ancho;
    etiquetaFuerza.nodo.posicion[1] = superiorHUD;

    const escalaPanelFuerza = escalaHUD / 2;
    nodoFuerzaHUD.escala = [escalaPanelFuerza, escalaPanelFuerza, 1];
    nodoFuerzaHUD.posicion[0] = canvas.width - MARGEN_HUD - 88 * escalaPanelFuerza;
    nodoFuerzaHUD.posicion[1] = superiorHUD - etiquetaFuerza.alto - 8 - 33 * escalaPanelFuerza;

    const textoPuntaje = `PUNTOS ${String(puntaje).padStart(5, '0')}`;
    const libreIzq = MARGEN_HUD + etiquetaCamara.ancho + SEPARACION_HUD;
    const libreDer = canvas.width - MARGEN_HUD - etiquetaFuerza.ancho - SEPARACION_HUD;
    const cabeEnFila = () => {
      const x = Math.round((canvas.width - etiquetaPuntaje.ancho) / 2);
      return x >= libreIzq && x + etiquetaPuntaje.ancho <= libreDer;
    };

    etiquetaPuntaje.setEscala(escalaHUD + 1);
    etiquetaPuntaje.actualizar(textoPuntaje);
    if (!cabeEnFila()) {
      etiquetaPuntaje.setEscala(escalaHUD);
      etiquetaPuntaje.actualizar(textoPuntaje);
    }

    // Rebote no lineal (easeOutBounce) en el eje Y al sumar puntos
    const desplazamientoBounce = tiempoPopPuntaje < 1
      ? (1 - easeOutBounce(tiempoPopPuntaje)) * 18
      : 0;

    etiquetaPuntaje.nodo.posicion[0] = Math.round((canvas.width - etiquetaPuntaje.ancho) / 2);
    etiquetaPuntaje.nodo.posicion[1] = (cabeEnFila()
      ? superiorHUD
      : superiorHUD - etiquetaCamara.alto - SEPARACION_HUD) - desplazamientoBounce;

    // Indicador de orientación de la torreta respecto al chasis
    const escalaOrientacion = escalaHUD === 1 ? 0.7 : 1;
    nodoOrientacion.visible = enPrimeraPersona;
    nodoOrientacion.escala = [escalaOrientacion, escalaOrientacion, 1];
    nodoOrientacion.posicion[0] = canvas.width / 2;
    nodoOrientacion.posicion[1] = MARGEN_HUD + 56 * escalaOrientacion;
    nodoChasisHUD.rotacion[2] = -anguloTorreta;

    raizHUD.actualizarMatrices();
    raizHUD.renderizar();

    finDeCuadro();
    requestAnimationFrame(loop);
  }

  requestAnimationFrame(loop);
}