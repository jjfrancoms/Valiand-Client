// Se ejecuta dentro de la página oficial de Blockbench que abre «Crear en
// Blockbench». Instala desde la tienda de Blockbench el plugin Minecraft Title
// Generator, escribe el nombre del servidor y añade una barra para devolver el
// título terminado. Valiand no incluye nada del plugin ni de sus texturas.
(() => {
  if (window.top !== window || location.hostname !== "web.blockbench.net" || window.__valiandTitle) return;
  window.__valiandTitle = true;
  const NAME = window.__VALIAND_TITLE_NAME__ || "";
  const PLUGIN = "minecraft_title_generator";
  const sleep = ms => new Promise(done => setTimeout(done, ms));
  const until = async (check, seconds) => {
    for (let i = 0; i < seconds * 5; i++) {
      try { const value = check(); if (value) return value; } catch { /* aún no cargó */ }
      await sleep(200);
    }
    throw new Error("Blockbench tardó demasiado en responder. Revisa tu internet y vuelve a abrir esta ventana.");
  };

  let state, use, text, dialog;
  let made = 0; // cubos del título hecho con el nombre; 0 si no lo hay
  const say = (message, error) => { state.textContent = message; state.style.color = error ? "#ff8f8f" : "#dfe5e1"; };
  const bar = () => {
    const node = document.createElement("div");
    node.id = "valiand-title-bar";
    node.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:100000;display:flex;align-items:center;gap:10px;padding:8px 12px 8px 18px;border-top:1px solid #3c4540;background:#101412;font:600 13px/1.35 system-ui,sans-serif";
    state = document.createElement("span");
    state.style.flex = "1";
    const make = (label, primary, action) => {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = label; button.disabled = true;
      button.style.cssText = `flex:none;height:34px;min-width:0;margin:0;padding:0 14px;border:1px solid ${primary ? "#f1f3ee" : "#3c4540"};border-radius:7px;background:${primary ? "#f1f3ee" : "transparent"};color:${primary ? "#101412" : "#f1f3ee"};font:inherit;cursor:pointer`;
      button.addEventListener("click", action);
      return button;
    };
    text = make("Añadir texto", false, () => BarItems.minecraft_title_add_text.click());
    use = make("Usar en Valiand", true, () => void send());
    node.append(state, text, use);
    document.body.append(node);
  };

  // Reparte el nombre en la línea grande de arriba y la pequeña de abajo.
  const lines = name => {
    const words = name.split(/\s+/).filter(Boolean);
    let best = [words.join(" ")], gap = Infinity;
    for (let i = 1; i < words.length; i++) {
      const top = words.slice(0, i).join(" "), bottom = words.slice(i).join(" ");
      const difference = Math.abs(top.length - bottom.length * .75);
      if (difference < gap) { gap = difference; best = [top, bottom]; }
    }
    return best;
  };

  // Escribe el nombre con las letras, la textura y el estilo elegidos en la
  // ventana del plugin, igual que si se pulsara «Finish» en cada línea.
  const build = async () => {
    const form = dialog.content_vue;
    const known = form.fonts[form.font].characters;
    const clean = [...form.text].map(char => {
      if (/\s/.test(char)) return " ";
      const lower = char.toLowerCase();
      if (known[lower]) return char;
      const plain = lower.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      return known[plain] ? plain : "";
    }).join("").trim();
    if (!clean) throw new Error("Escribe el nombre en «Text»: esta letra no tiene esos caracteres.");
    for (const item of [...Outliner.root]) item.remove();
    const original = form.text, type = form.type;
    for (const [index, line] of lines(clean).entries()) {
      const before = Cube.all.length;
      form.text = line;
      form.type = index ? "bottom" : "top";
      dialog.onConfirm();
      await until(() => Cube.all.length > before, 20);
      for (let count = -1; count !== Cube.all.length;) { count = Cube.all.length; await sleep(500); }
    }
    form.text = original; form.type = type;
    made = Cube.all.length;
    text.textContent = "Cambiar estilo";
  };

  // Imagen del título sin fondo, con el ángulo de los títulos de Minecraft y
  // recortada a su contorno.
  const render = () => {
    const width = 2400, height = 1500;
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    const hidden = [];
    const hide = object => { if (object.visible) { object.visible = false; hidden.push(object); } };
    try {
      renderer.setSize(width, height);
      renderer.setClearColor(0, 0);
      renderer.outputEncoding = Preview.selected.renderer.outputEncoding;
      unselectAllElements();
      // Blockbench aclara lo que está seleccionado: aquí se dibuja sin eso.
      for (const cube of Cube.all) {
        const light = cube.mesh.geometry.attributes.highlight;
        if (light) { light.array.fill(0); light.needsUpdate = true; }
      }
      const keep = new Set();
      for (const cube of Cube.all) for (let part = cube.mesh; part; part = part.parent) keep.add(part);
      Canvas.scene.traverse(object => {
        if (object.isLine || object.isSprite || object.type === "LineSegments" || (object.isMesh && !keep.has(object))) hide(object);
      });
      const box = new THREE.Box3();
      for (const cube of Cube.all) if (cube.visibility !== false) box.expandByObject(cube.mesh);
      const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      const far = Math.max(size.x, size.y * 1.6, size.z * 1.2, 40) * 1.75;
      const camera = new THREE.PerspectiveCamera(40, width / height, Math.max(1, far / 20), far * 4);
      camera.position.copy(center).add(new THREE.Vector3(0, -170, -320).normalize().multiplyScalar(far));
      camera.lookAt(center);
      camera.updateMatrixWorld();
      renderer.render(Canvas.scene, camera);
      const full = document.createElement("canvas");
      full.width = width; full.height = height;
      const pen = full.getContext("2d");
      pen.drawImage(renderer.domElement, 0, 0, width, height);
      const pixels = pen.getImageData(0, 0, width, height).data;
      let left = width, top = height, right = -1, bottom = -1;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3] > 8) {
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      if (right < 0) throw new Error("El título está vacío.");
      const w = right - left + 1, h = bottom - top + 1, scale = Math.min(1, 1400 / w, 900 / h);
      const out = document.createElement("canvas");
      out.width = Math.round(w * scale); out.height = Math.round(h * scale);
      const outPen = out.getContext("2d");
      outPen.imageSmoothingQuality = "high";
      outPen.drawImage(full, left, top, w, h, 0, 0, out.width, out.height);
      return out;
    } finally {
      for (const object of hidden) object.visible = true;
      renderer.dispose();
      renderer.forceContextLoss();
    }
  };

  // Único permiso de esta ventana: entregar la imagen al launcher.
  const send = async () => {
    try {
      if (!MinecraftEULA.isAccepted(PLUGIN)) return say("Primero acepta las condiciones de Minecraft en la ventana del plugin.", true);
      use.disabled = true;
      // Sin título, o con el estilo recién cambiado, se hace con el nombre. Lo
      // que se haya montado a mano se respeta.
      const open = Dialog.open === dialog;
      if (!Cube.all.length || (open && made === Cube.all.length)) { say("Creando el título…"); await build(); }
      else if (open) dialog.close();
      say("Preparando tu título…");
      await sleep(50);
      const blob = await new Promise(done => render().toBlob(done, "image/png"));
      if (!blob) throw new Error("No se pudo crear la imagen.");
      const image = await new Promise((done, fail) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result).split(",")[1]);
        reader.onerror = () => fail(new Error("No se pudo leer la imagen."));
        reader.readAsDataURL(blob);
      });
      await window.__TAURI_INTERNALS__.invoke("plugin:title-maker|title_ready", { image });
      // El launcher cierra esta ventana al guardarlo; si sigue abierta, no pudo.
      say("Enviado a Valiand. Si esta ventana no se cierra, mira el aviso en el launcher.");
    } catch (error) { say(error.message || String(error), true); }
    finally { use.disabled = false; }
  };

  const start = async () => {
    await until(() => document.body, 30);
    bar();
    say("Abriendo Blockbench…");
    try {
      await until(() => Blockbench.setup_successful && Plugins.all.length > 20, 60);
      if (!Formats.minecraft_title) {
        say("Cargando Minecraft Title Generator…");
        const plugin = Plugins.all.find(item => item.id === PLUGIN);
        if (!plugin) throw new Error("Blockbench no encontró Minecraft Title Generator en su tienda.");
        if (!plugin.installed) await plugin.install();
        await until(() => Formats.minecraft_title, 60);
      }
      if (Dialog.open) Dialog.open.hide();
      Formats.minecraft_title.new();
      dialog = await until(() => Dialog.stack.concat(Dialog.open || []).find(item => item.id === "new_minecraft_title_text" && item.content_vue), 30);
      // La primera «a» va en mayúscula: el plugin la dibuja con la cara de creeper.
      if (NAME) dialog.content_vue.text = NAME.toLowerCase().replace("a", "A");
      // Empieza con la hierba de Minecraft; se cambia en «Texture».
      try {
        const form = dialog.content_vue;
        await until(() => form.fonts[form.font].textures.grass && form.textures.length, 15);
        form.texture = "grass";
        form.variant = null;
        await form.updatePreview();
      } catch { /* sin esa textura se queda la normal del plugin */ }
      text.disabled = use.disabled = false;
      say("Elige el estilo (la vista dice «EXAMPLE TEXT», es solo una muestra) y pulsa «Usar en Valiand»: saldrá con tu nombre.");
    } catch (error) { say(error.message || String(error), true); }
  };
  void start();
})();
