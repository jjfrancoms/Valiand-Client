# Branding de Valiand

El aspecto del launcher está fijo en el código. Para cambiarlo hay que publicar una
versión nueva de Valiand. La identidad de cada red (logo, fondo y acento de los
servidores) es aparte: el owner la publica desde el panel Owner sin sacar versión.

## Dónde está cada cosa

| Qué | Archivo |
| --- | --- |
| Colores, fuente, redondeo y blur | `launcher/src/theme.css` |
| Estilos de los componentes (no tienen colores propios) | `launcher/src/styles.css` |
| Nombre de la app y título de la ventana | `launcher/src-tauri/tauri.conf.json` (`productName`, `title`) y `<title>` en `launcher/index.html` |
| Ícono de la app | `launcher/src-tauri/icons/` |
| Título 3D de Inicio: letras, texturas y estilos rápidos | `launcher/src/title3d.ts` y `launcher/src/title3d.css` |
| Logo, fondo y acento de la red y de cada servidor | Panel Owner → `network/network.json` y `network/servers/*/server.json` |

## Cómo funciona `theme.css`

`styles.css` no tiene ningún color escrito a mano: cada color sale de una variable
de `theme.css`. Así, cambiar un valor del tema cambia todo el launcher a la vez.

1. **Escala gris** (`--gray-00` a `--gray-19`). Es el tono de todo el launcher: del
   00 (fondo de la ventana) al 19 (blanco). Los paneles de cristal, las líneas y las
   sombras transparentes también salen de esta escala. Para teñir el launcher (por
   ejemplo, a un negro morado), cambia la escala completa y mantén el orden de oscuro
   a claro.
2. **Marca** (`--brand`, `--brand-hover`, `--brand-text`). Botón PLAY, botones
   principales y detalles de acento. `--brand-text` es el color del texto sobre la
   marca: tiene que leerse bien encima de ella.
3. **Estados** (`--success`, `--warning`, `--danger` y sus variantes). En línea,
   cambios sin guardar, errores y botones de peligro.
4. **Tipografía y formas** (`--font-sans`, `--ui-radius`, `--ui-radius-sm`,
   `--glass-blur`).

La sección **Alias** de `theme.css` conecta estas variables con los componentes. No
hace falta tocarla.

## Reglas para mantenerlo ordenado

- No escribas colores en `styles.css`. Usa una variable de `theme.css` y, si te falta
  un color, añádelo primero al tema.
- Para transparencias usa la escala con `color-mix`, por ejemplo
  `color-mix(in srgb, var(--gray-19) 8%, transparent)` para una línea suave. Así
  también cambian cuando cambias el tema.
- Revisa que el texto se lea bien: texto principal sobre `--gray-01` y `--brand-text`
  sobre `--brand`, con contraste de al menos 4.5:1.

## Probar un cambio

```
cd launcher
npm run tauri dev
```

Edita `theme.css` con el launcher abierto: los cambios se ven al guardar.
