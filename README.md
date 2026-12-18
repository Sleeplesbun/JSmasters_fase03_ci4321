# Fase 03: Partículas

Juego de tanques en 3D con estética cyberpunk, hecho con WebGL2 y TypeScript para Computación Gráfica I (CI4321). Todo se dibuja con el módulo FixedFunction v1.2 del curso, incluidas la interfaz y las partículas.

## Integrantes

- Daniela Villalobos
- Enrique Thiers

## Cómo correrlo

Necesitas [Node.js](https://nodejs.org) 20.19 o más reciente.

1. Abre una terminal dentro de la carpeta del proyecto.
2. Instala las dependencias (solo la primera vez):

   ```
   npm install
   ```

3. Inicia el juego:

   ```
   npm run dev
   ```

4. Abre en el navegador la dirección que aparece en la terminal (normalmente `http://localhost:5173`).

## Controles

| Tecla | Qué hace |
|---|---|
| W / S | Avanza / retrocede el tanque |
| A / D | Gira la base del tanque a la izquierda / derecha |
| ← → | Gira la torreta a la izquierda / derecha |
| X | Centra la torreta con el frente del tanque |
| ↑ ↓ | Sube / baja el cañón (entre 5° y 85°) |
| 1, 2, 3 | Elige el nivel de fuerza del disparo |
| F | Pasa al siguiente nivel de fuerza (1 → 2 → 3 → 1) |
| Espacio | Dispara (solo si la bala está disponible en el cañón) |
| C | Cambia de cámara: tercera persona → cenital → primera persona |
| V | Cambia el color del tanque |
| L | Enciende / apaga el puntero láser que muestra la trayectoria |
| M | Enciende / apaga la música |
| R | Reinicia el juego |

### Teclas para probar los efectos de la Fase 3

| Tecla | Qué hace |
|---|---|
| G | Detona una explosión delante del tanque |
| T | Turbo: durante 1,6 segundos las llamas de los propulsores crecen y, al avanzar con W, el tanque va más rápido |
| P | Enciende / apaga la lluvia |
| B | Lleva el vórtice de energía frente al tanque y lanza una ráfaga |
| I | Enciende / apaga la inteligencia artificial de los drones |

En primera persona, el indicador de abajo muestra el tanque desde arriba: el cañón marca hacia dónde miras y la flecha del chasis, hacia dónde avanza W.

Si el tanque sale del terreno, cae por gravedad y el juego se reinicia.

## Partículas

Todos los efectos usan el mismo sistema (`src/particulas.ts`) con distintos parámetros por emisor:

| Familia | Efectos | Cómo verlo |
|---|---|---|
| Ráfagas balísticas y de impulso | Explosiones, chispas y fogonazo del cañón | Espacio o G |
| Estelas y movimiento anclado | Estela del proyectil y propulsores del tanque | Espacio, WASD o T |
| Clima ambiental y continuo | Lluvia de neón | Activa al inicio; P la alterna |
| Enjambres y campos atractores | Vórtice de energía que cae en espiral hacia su centro | Activo al inicio; B lo acerca |

- **Billboards esféricos**: cada partícula se arma sobre los ejes de la cámara y siempre la mira de frente.
- **Dibujo por lotes**: todas las partículas comparten un buffer y un atlas de sprites, y se dibujan en orden junto con las palmeras.

## Extras

- **Interpolaciones no lineales** (`src/easing.ts`): Cubic en las transiciones de cámara, Elastic en el retroceso del cañón, Bounce en el puntaje y Back en las partículas del vórtice.
- **Steering behaviors cinemáticos** (`src/steering.ts`): los drones patrullan (Wander), evaden al tanque y a los proyectiles (Evade) y regulan su altura (Arrive).

## Créditos

- **FixedFunction v1.2**: módulo del curso, del repositorio [computer-graphics-usb](https://github.com/jorge-codes/computer-graphics-usb).
- **Fuente**: *BoldPixels Font by Yūki (@YukiPixels)*, licencia [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Disponible en [yukipixels.itch.io/boldpixels](https://yukipixels.itch.io/boldpixels).
- **Texturas y sprites** (suelo, muros, cajas, blindaje, palmeras, arbustos y cielo): creados por el equipo con el script `herramientas/generar_texturas.py` (Python, NumPy y Pillow). Para volver a generarlas: `python herramientas/generar_texturas.py src/assets/texturas`.
- **Sprites de partículas**: generados por código en `src/particulas.ts`.
- **Música** (`public/audio/arasaka.mp3`): https://www.youtube.com/watch?v=6kyFCOVT4Zc
