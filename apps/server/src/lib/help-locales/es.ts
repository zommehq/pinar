import type { HelpLocale } from "../help-content";

const locale = {
  ui: {
    articlesFound:
      "{count, plural, one {# artículo encontrado} other {# artículos encontrados}}",
    articleGuide: "En esta guía",
    articleNotFound: "Artículo no encontrado",
    articleNotFoundDescription: "Este artículo no existe.",
    backToHelp: "Volver al Centro de ayuda",
    breadcrumb: "Ruta de navegación",
    categories: "Categorías",
    categoryArticles: "artículos",
    categoryNotFound: "Categoría no encontrada",
    categoryNotFoundDescription: "Esta categoría no existe.",
    clearSearch: "Borrar búsqueda",
    explore: "Explorar",
    help: "Ayuda",
    helpCategories: "Categorías de ayuda",
    helpNavigation: "Navegación de ayuda",
    homeDescription:
      "Orientación basada en la documentación del proyecto, el historial de entregas y el comportamiento realmente implementado.",
    homeHeading: "¿Cómo podemos ayudarte?",
    homeMetaDescription:
      "Aprende a capturar, organizar, compartir y revisar comentarios visuales con Pinar.",
    homeMetaTitle: "Centro de ayuda de Pinar",
    minutes: "min",
    noArticlesFound: "No se encontraron artículos.",
    notFoundDescription:
      "Usa el Centro de ayuda para encontrar la guía publicada.",
    onThisPage: "En esta página",
    openScreenshot: "Abrir el screenshot a tamaño completo",
    pageTitleSuffix: "Ayuda de Pinar",
    popularArticles: "Artículos populares",
    popularDescription:
      "Los caminos más usados para iniciar y cerrar una revisión.",
    searchLabel: "Buscar en el Centro de ayuda",
    searchPlaceholder: "Busca capturas, agentes, planes…",
    searchResults: "Resultados de búsqueda",
    seeAllCategory: "Ver todo de la categoría",
    stillNeedContext: "¿Aún necesitas contexto?",
    visualExample: "Ejemplo visual:",
  },
  categories: {
    "getting-started": {
      title: "Primeros pasos",
      description:
        "Instala Pinar, haz una primera captura y elige dónde vive tu trabajo.",
    },
    captures: {
      title: "Capturas y pins",
      description:
        "Selecciona páginas con precisión, anótalas, enmascara áreas sensibles y vuelve a abrir el resultado.",
    },
    agents: {
      title: "Agentes de IA",
      description:
        "Envía contexto visual a agentes de código y cierra el ciclo de revisión con seguridad.",
    },
    workspace: {
      title: "Proyectos y colecciones",
      description:
        "Organiza, busca, mueve, comparte y revisa sesiones de captura.",
    },
    cloud: {
      title: "Nube y planes",
      description:
        "Entiende cuentas, planes, créditos, almacenamiento, retención y el uso de enlaces públicos.",
    },
    privacy: {
      title: "Privacidad y datos",
      description:
        "Conoce qué almacena Pinar, qué elimina y qué controles permanecen en tus manos.",
    },
  },
  screenshots: {
    "capture-workspace": {
      alt: "Espacio de trabajo de Pinar con tarjetas de sesión anotadas, recuentos de pins, proyectos, colecciones, búsqueda y controles de cuenta.",
      caption:
        "El espacio de trabajo reúne páginas capturadas, recuentos de pins, proyectos, colecciones, búsqueda y el estado de la cuenta en una sola vista operativa.",
    },
    "capture-toolbar": {
      alt: "Barra de captura de Pinar con controles para finalizar la sesión, revisarla con Tab y ocultarla con Escape.",
      caption:
        "Una sesión continua sigue la navegación, conserva la numeración de los pins y mantiene la barra oculta tras Escape hasta que vuelvas a abrir Pinar explícitamente.",
    },
    "capture-session-review": {
      alt: "Panel opaco de revisión de sesión de Pinar con comentario editable, objetivo seleccionado, ruta DOM, miniatura y control para eliminar.",
      caption:
        "Tab sustituye la barra de captura por la revisión de la sesión, donde puedes editar o eliminar pins antes de finalizar o descartar.",
    },
    "capture-review": {
      alt: "Página con pins de elemento listos para revisión con estructura y evidencia técnica capturadas.",
      caption: "Los pins de elemento conservan la estructura capturada y la evidencia técnica que acompañan el comentario entregado al agente.",
    },
    "capture-copy-failed": {
      alt: "Pinar informa de que no se pudo finalizar la sesión y mantiene los pins disponibles para revisar y reintentar.",
      caption:
        "Un fallo al finalizar muestra un error accionable y conserva la sesión completa para revisarla y volver a intentarlo.",
    },
    "capture-full-page": {
      alt: "Superposición de Pinar en un documento largo que continúa bajo la primera ventana, lista para una captura de página completa cosida.",
      caption:
        "La captura de página completa desplaza y cose el documento para que la captura copiada incluya el contenido bajo el pliegue.",
    },
    "capture-viewer": {
      alt: "Visor de sesión de Pinar con todas las capturas anotadas en un mismo lienzo de desplazamiento y zoom y todas las notas en el panel derecho.",
      caption:
        "Una sesión guardada se abre como un solo registro sin importar el número de páginas, con todas las imágenes y anotaciones juntas.",
    },
    "extension-options": {
      alt: "Opciones de la extensión Pinar en la pestaña Preferencias, con destinos local y remoto, idioma y tema.",
      caption:
        "La pestaña Preferencias reúne el destino de almacenamiento, el idioma y la apariencia de la extensión.",
    },
    "extension-preferences": {
      alt: "Opciones de la extensión Pinar en la pestaña Captura, con el detalle compacto o completo de la copia para IA y el interruptor de incluir captura.",
      caption:
        "Captura define la entrega compacta o completa y si la siguiente copia incluye captura; Guardar escribe esas opciones antes de la próxima copia.",
    },
    "help-navigation": {
      alt: "Artículo de ayuda de Pinar con navegación por categorías, enlaces a los otros artículos de la categoría, secciones estructuradas y navegación en la página.",
      caption:
        "Las páginas de ayuda mantienen juntos la categoría, los procedimientos vecinos, las secciones del artículo y los caminos de recuperación.",
    },
    privacy: {
      alt: "Página del centro legal de Pinar mostrando los documentos de política publicados.",
      caption:
        "El centro legal reúne las reglas de datos, retención, uso aceptable, reembolso, licencias y subprocesadores en un único lugar auditable.",
    },
    "workspace-table": {
      alt: "Tabla del espacio de trabajo de Pinar con búsqueda, filtros, recuentos de pins, fechas de creación, paginación y acciones por fila.",
      caption:
        "La vista de tabla organiza búsqueda, filtros, recuentos de pins, fechas, paginación y acciones de sesión en un flujo fácil de recorrer.",
    },
    "sign-in-email": {
      alt: "Pantalla de acceso a la cuenta de Pinar con el flujo de código por correo electrónico seleccionado.",
      caption:
        "Las cuentas registradas solicitan un código de corta duración por correo y completan la verificación en la misma superficie de acceso.",
    },
    pricing: {
      alt: "Página de precios de Pinar que compara Free, Pro anual, complementos de almacenamiento y opciones de créditos de IA.",
      caption:
        "La superficie de precios muestra los límites del plan, la cadencia de facturación, los complementos de almacenamiento y las compras de créditos de IA antes del checkout.",
    },
    updates: {
      alt: "Detalle de versión de Pinar con la fecha de publicación, la versión, los cambios y la navegación a las versiones anterior y siguiente.",
      caption:
        "Las notas de versión publicadas hacen que el comportamiento instalado y los cambios operativos se puedan rastrear por versión.",
    },
    "capture-shortcuts": {
      alt: "Pestaña Atajos de las opciones de la extensión Pinar, con comandos del navegador y teclas de la superposición durante la captura.",
      caption:
        "La pestaña Atajos muestra los atajos de Chrome junto a las teclas de la superposición para pin, selección, máscara, copiar y cancelar.",
    },
    "capture-types": {
      alt: "Superposición de Pinar con un pin numerado en un encabezado y una región seleccionada alrededor de la tarjeta del total del pedido.",
      caption:
        "Los pins de elemento y las regiones libres pueden compartir la misma superposición para que la captura copiada conserve el destino del DOM y el agrupamiento visual.",
    },
    "capture-pins": {
      alt: "Superposición de Pinar con tres marcadores numerados en un encabezado, el correo del cliente y el botón de pago.",
      caption:
        "Cada pin conserva su número y comentario para que una captura apunte a varios elementos de la misma página.",
    },
    "capture-selection": {
      alt: "Superposición de Pinar destacando un encabezado con el contorno azul de selección antes de confirmar el pin.",
      caption:
        "La selección inteligente recuadra el elemento bajo el cursor para recorrer el DOM con las flechas antes de fijar el pin.",
    },
    "capture-masks": {
      alt: "Superposición de Pinar con una máscara de privacidad cubriendo el correo del cliente y un pin numerado en el encabezado.",
      caption:
        "La máscara oculta píxeles sensibles en la captura copiada sin quitar los comentarios de los pins que aún describen la página.",
    },
    "capture-copied": {
      alt: "Pinar confirma que la sesión de captura completa se copió correctamente.",
      caption:
        "Una finalización correcta confirma el resultado, cierra la superposición y deja un único paquete correlacionado en el portapapeles.",
    },
    "install-pinar": {
      alt: "Pestaña Preferencias de la extensión Pinar con el botón Descargar Pinar junto a la opción Servidor Local.",
      caption:
        "La pestaña Preferencias ofrece la descarga de la aplicación Pinar junto a Servidor Local para que el auxiliar arranque en este equipo.",
    },
    "options-local": {
      alt: "Pestaña Preferencias de la extensión Pinar con Servidor Local seleccionado y las capturas quedando en este equipo.",
      caption:
        "Servidor Local guarda el historial y las capturas en este equipo y no exige la aceptación legal del servicio alojado.",
    },
    "workspace-nested": {
      alt: "Barra lateral del espacio de trabajo de Pinar con una colección seleccionada en el árbol del proyecto y las tarjetas de sesión coincidentes.",
      caption:
        "Seleccionar una colección filtra el espacio de trabajo a esa rama para que las carpetas anidadas queden visibles junto a las sesiones que contienen.",
    },
    "workspace-review": {
      alt: "Tabla del espacio de trabajo de Pinar con el filtro de estado de Revisión abierto sobre las filas de sesión.",
      caption:
        "La vista de tabla combina la búsqueda con filtros de estado de Revisión para recorrer pins abiertos, aceptados y reabiertos entre sesiones.",
    },
    "workspace-security": {
      alt: "Selector de proyecto del espacio de trabajo de Pinar abierto en el proyecto protegido Personal.",
      caption:
        "El espacio de trabajo local recupera un proyecto Personal y una Inbox protegidos cuando el historial no abre, en lugar de bloquear la aplicación.",
    },
    "legal-retention": {
      alt: "Centro legal de Pinar abierto en el documento de Retención de datos.",
      caption:
        "La política de Retención de datos indica cuánto tiempo se conservan las capturas alojadas, los registros de facturación y los datos de cuenta relacionados.",
    },
    "sharing-markdown": {
      alt: "Visor público de proyecto de Pinar con el botón Copiar Markdown sobre las tarjetas de sesión compartidas.",
      caption:
        "Un enlace no listado de proyecto o colección permite a cualquiera con la URL copiar el Markdown combinado sin iniciar sesión.",
    },
    "preferences-privacy": {
      alt: "Pestaña Captura de la extensión Pinar mostrando métricas opcionales del ciclo y claves extra de URL para ocultar.",
      caption:
        "Las preferencias de privacidad añaden claves extra de consulta que se eliminan de las URL capturadas y mantienen las métricas del ciclo apagadas hasta que optas.",
    },
    "pricing-credits": {
      alt: "Tarjeta de complemento de la página de precios de Pinar para 500 créditos de IA, con compra y validez de doce meses.",
      caption:
        "Los créditos de IA se venden como complemento con validez de doce meses, separados del almacenamiento del plan y de la cadencia de facturación.",
    },
    assistant: {
      alt: "Espacio de trabajo de Pinar con el panel del asistente abierto junto a las tarjetas de sesión, con una pregunta, la respuesta y una tarjeta de propuesta con Confirmar y Rechazar.",
      caption: "El asistente responde en un panel lateral y propone cada cambio en una tarjeta, así que nada del espacio de trabajo cambia hasta que confirmas.",
    },
  },
  articles: {
    "install-pinar": {
      title: "Instalar Pinar",
      summary: "Instala la extensión de Chrome y abre la aplicación Pinar en tu equipo.",
      sections: [
        {
          heading: "Extensión del navegador",
          paragraphs: [
            "Instala Pinar desde la [Chrome Web Store](https://chromewebstore.google.com/detail/pinardev/idpeaokdndjedekacfdfbilcolpholbo).",
          ],
          bullets: [
            "Fija el icono de Pinar en el menú de extensiones de Chrome para que permanezca visible.",
            "Abre la [ficha de Chrome Web Store](https://chromewebstore.google.com/detail/pinardev/idpeaokdndjedekacfdfbilcolpholbo) para añadir la extensión oficial.",
          ],
        },
        {
          heading: "La aplicación Pinar",
          paragraphs: [
            "En macOS, la aplicación Pinar está en la barra de menús. En Windows, está en el área de notificación. Abre la aplicación Pinar para empezar a capturar. En Linux, instálala con el comando de abajo.",
          ],
          bullets: [
            "Las capturas permanecen en este equipo. Usa “Abrir carpeta” para verlas.",
            "En macOS y Windows, “Iniciar al iniciar sesión” mantiene Pinar disponible después de iniciar sesión.",
            "Si una captura no tiene imagen, abre Pinar e inténtalo de nuevo.",
          ],
        },
        {
          heading: "Instalar y abrir",
          paragraphs: [
            "Descarga la aplicación Pinar con los enlaces de abajo, instálala y ábrela.",
            "Con Pinar abierto, elige “Abrir el espacio de trabajo”. Si muestra “Servidor local: desactivado”, elige “Iniciar”. Si las capturas pegadas dejan de llegar, abre Pinar otra vez.",
          ],
          bullets: [
            "macOS: [descarga la aplicación Pinar](https://releases.pinar.dev/tray/latest/macos-arm64-Pinar.dmg), abre la imagen de disco y arrástrala a “Aplicaciones”.",
            "Windows: [descarga la aplicación Pinar](https://releases.pinar.dev/tray/latest/win-x64-Pinar-Setup.zip), extráela y ejecuta `Pinar-Setup.exe` junto a la carpeta `.installer`. El icono aparece en el área de notificación.",
            "Windows: la primera ejecución puede mostrar “Windows protegió tu PC”. Elige “Más información” y luego “Ejecutar de todas formas”.",
            "Linux: `curl -fsSL https://pinar.dev/install.sh | sh`",
          ],
        },
        {
          heading: "Actualizar la aplicación de escritorio",
          paragraphs: [
            "El menú de Pinar busca actualizaciones por sí solo y cuando eliges “Buscar actualizaciones…”. Una versión más nueva se descarga en segundo plano mientras el menú muestra “Descargando {version}…”. Elige “Actualizar a {version}” para aplicar la actualización descargada: la aplicación se reabre en la nueva versión, y el servidor local se reinicia con ella. Cuando no hay nada más nuevo, el menú muestra “Está actualizado” durante un momento.",
            "Si una comprobación falla, la aplicación permanece abierta y el menú muestra “Error al buscar actualizaciones”. Elige ese elemento para volver a ejecutar la comprobación. Lee lo que cambia cada versión en la página “Novedades” del sitio, o abre el enlace “Novedades” en Configuración → Acerca de, que está junto a la versión de tu build.",
          ],
          bullets: [
            "Una comprobación fallida solo bloquea la propia actualización: la versión en ejecución, tus capturas y el servidor local siguen funcionando.",
            "La aplicación de escritorio busca actualizaciones al iniciar, así que el menú suele mostrar el resultado sin que lo pidas.",
          ],
        },
        {
          heading: "Ganchos de sesión del agente",
          paragraphs: [
            "Todos los agentes compatibles registran un gancho de sesión de Pinar. Cuando abres una sesión en Claude Code, Codex, Cursor, Grok, Antigravity, Pi u OMP, el gancho abre Pinar y se asegura de que el servidor local esté en ejecución antes de que el agente empiece a trabajar.",
            "La aplicación de escritorio de Pinar registra estos ganchos al iniciar, y los instaladores de línea de comando los registran mientras instalan el auxiliar, así que no hay nada que configurar por agente. Consulta [Instalar Pinar](/help/getting-started/install-pinar).",
          ],
          bullets: [
            "El gancho solo abre la aplicación o inicia el servidor local. No lee tus archivos ni cambia lo que hace el agente.",
            "Volver a ejecutar el instalador, o reiniciar la aplicación de escritorio, vuelve a registrar los ganchos si los limpiaste o cambiaste de agente.",
          ],
        },
        {
          heading: "Instalación por línea de comando en Linux y Windows",
          paragraphs: [
            "En Linux y Windows puedes instalar el auxiliar de Pinar desde la línea de comando en lugar de la aplicación de escritorio. El instalador de una línea descarga el auxiliar a una carpeta de tu cuenta de usuario, añade esa carpeta a tu PATH y registra los ganchos de sesión del agente, para que una nueva sesión de terminal encuentre el auxiliar de inmediato.",
            "El auxiliar es el mismo servicio local de Pinar que ejecuta la aplicación de escritorio: guarda las capturas en este equipo y sirve el espacio de trabajo y el visor locales. Consulta [Instalar Pinar](/help/getting-started/install-pinar).",
          ],
          bullets: [
            "Usa la línea de comando en equipos sin la aplicación de escritorio, o cuando gestionas Pinar desde una terminal remota.",
            "Instalar tanto la aplicación de escritorio como el auxiliar de línea de comando es seguro: usan el mismo servicio local y las mismas capturas.",
          ],
        },
      ],
    },
    "first-capture": {
      title: "Hacer la primera captura",
      summary:
        "Fija elementos en una o más páginas, revisa la sesión continua y finaliza un único paquete correlacionado.",
      sections: [
        {
          heading: "Crea una sesión continua",
          paragraphs: [
            "Abre Pinar, haz clic en un elemento o arrastra un área libre, escribe el comentario y pulsa `Enter`. El primer pin inicia una sesión. Cada pin captura su propia imagen de inmediato y puedes navegar a otras páginas sin finalizar.",
          ],
          bullets: [
            "La numeración de los pins continúa en todas las páginas de la misma sesión.",
            "`Shift+Enter` añade un salto de línea. `Escape` cierra un borrador u oculta la barra si no hay ningún borrador abierto.",
            "Una vez oculta, la barra permanece así durante la navegación hasta que vuelvas a invocar la extensión o su atajo.",
            "Recargar la pestaña anotada no termina la sesión; cuando la pestaña termina de cargar de nuevo, Pinar restaura la sesión en curso y sus pins.",
          ],
        },
        {
          heading: "Revisa antes de finalizar",
          paragraphs: [
            "Pulsa `Tab` para sustituir la barra por la revisión de la sesión. Edita comentarios, consulta el elemento o región, el título de la página, la ruta DOM y la miniatura, o elimina un pin con X. Pulsa `Tab` de nuevo para volver a capturar.",
          ],
          bullets: [
            "La revisión restaura el cursor normal de la página y no recibe el foco solo por pulsar `Tab`.",
            "Dentro del editor de comentarios, `Tab` conserva la navegación normal del teclado.",
          ],
        },
        {
          heading: "Finaliza o cancela la sesión",
          paragraphs: [
            "Usa `Command+Enter` en macOS o `Alt+Enter` en Windows y Linux, o el botón Finalizar sesión, para finalizar la sesión completa. Lo que se copia depende de la opción Al finalizar: Prompt copia el texto de entrega de la sesión, Enlace copia solo el enlace de la sesión y No finaliza sin copiar. Pinar confirma el éxito de forma visible. Si falla, muestra un error accionable y conserva la sesión para revisarla y reintentar. Descartar sesión la termina sin copiar. En Pinar Cloud el enlace es privado: solo se abre con acceso autenticado (API key o MCP) o si lo compartes de forma explícita.",
            "Trata el contenido del portapapeles como una unidad: instrucciones legibles, una URL opcional del visor y un bloque delimitado pinar-visual-context por página. Cada bloque incluye su propia captura, `captureId`, `pinId`, URL y localizadores. Los distintivos numerados son superposiciones de anotación. No reescribas `captureId` ni `pinId`.",
          ],
          bullets: [
            "Una sesión sin pins guardados no puede finalizar.",
            "El almacenamiento local y el remoto usan el mismo comportamiento de sesión continua.",
            "Mantén abierta la aplicación local de Pinar con el almacenamiento local para conservar capturas y visor.",
          ],
        },
      ],
    },
    "local-or-cloud": {
      title: "Elegir almacenamiento local o en la nube",
      summary:
        "Usa el espacio de trabajo local sin conexión o conecta una cuenta para almacenamiento gestionado en la nube y para compartir.",
      sections: [
        {
          heading: "Local",
          paragraphs: [
            "El modo local guarda el historial y los screenshots en este equipo. El espacio de trabajo local permanece disponible sin una cuenta.",
          ],
        },
        {
          heading: "Nube",
          paragraphs: [
            "Cuando la cuenta autenticada es elegible en la oferta actual, el modo nube ofrece acceso remoto al espacio de trabajo, retención gestionada, facturación y enlaces de uso compartido no listados. La aplicación local y un servidor self-hosted siguen siendo gratuitos. En Pinar Cloud, la transcripción de voz sigue siendo un beneficio de Pro y no forma parte de una evaluación; la aplicación local puede transcribir voz con tu propio endpoint de IA. Aceptas las políticas vigentes antes de que se almacene nada de forma remota.",
          ],
          bullets: [
            "En las opciones de la extensión, “Guardar Historial de Anotaciones” (visible en el modo nube cuando tienes sesión iniciada) controla si la sesión se almacena en el servidor de Pinar Cloud para que el visor, la reapertura y la revisión sigan funcionando. Las capturas locales siempre permanecen en este dispositivo.",
          ],
        },
        {
          heading: "Cómo se abren de verdad las sesiones locales y en la nube",
          paragraphs: [
            "El historial local empieza con un proyecto “Personal” protegido y una colección “Inbox” protegida que no puedes anidar ni eliminar como las carpetas normales. Las capturas permanecen en este equipo y puedes abrirlas desde el espacio de trabajo local.",
            "El almacenamiento en la nube comienza después de aceptar los “Términos”, la “Privacidad” y el “Uso Aceptable” vigentes y confirmar un código por correo. Las cuentas “Free” y Pro usan el mismo acceso. Los enlaces compartidos siguen siendo legibles para cualquiera que tenga la URL no listada.",
          ],
          bullets: [
            "El espacio de trabajo local permanece en este equipo y no necesita una cuenta en la nube.",
            "Si el historial local no puede abrir su almacén habitual, Pinar recupera un catálogo usable en lugar de cerrarse de golpe.",
            "Los enlaces de uso compartido en la nube no exigen una sesión del espacio de trabajo: cualquiera con la URL no listada puede leer el Markdown o la imagen.",
          ],
        },
        {
          heading: "Cómo difieren las interfaces local y en la nube",
          paragraphs: [
            "Las mismas páginas se comportan de forma distinta según el almacenamiento. En la aplicación local, el visor de la sesión, las páginas de proyecto, colección y lote, y el Markdown se abren en este equipo sin una cuenta. En Pinar Cloud, esas páginas permanecen privadas hasta que publicas un share: el Markdown privado solo se abre con tu cuenta o una clave autorizada.",
            "En la aplicación local, las páginas Planes y de acceso se abren en pinar.dev en lugar de cargarse en este equipo.",
          ],
          bullets: [
            "El visor local no muestra los resultados de ejecución de agentes. Sí muestra los comentarios guardados en los pins, incluidos los que los agentes añaden por MCP. Pinar Cloud también muestra los resultados de ejecución de agentes en el hilo de revisión.",
            "Los controles de uso compartido en el visor — publicar un share, copiar su enlace y revocarlo — se ofrecen solo en Pinar Cloud.",
            "La acción “Generar pasos escritos” en el visor se ofrece solo en Pinar Cloud.",
          ],
        },
      ],
    },
    "shortcuts-and-navigation": {
      title: "Atajos de teclado",
      summary:
        "Captura, recorre el DOM, enmascara contenido y copia sin dejar el teclado.",
      sections: [
        {
          heading: "Durante la captura",
          paragraphs: [
            "Pinar intercepta solo sus atajos de captura activos para que la página anfitriona no reciba la misma pulsación.",
          ],
          bullets: [
            "`Enter` fija el elemento bajo el puntero; `Arrow Up` selecciona su padre y `Arrow Down` vuelve a un hijo.",
            "`M` activa o desactiva el dibujo de máscaras de privacidad. `Escape` cancela un borrador o una máscara; sin borrador, limpia los pins y oculta la barra.",
            "`R` alterna la superposición en vivo entre solo los pins numerados y los pins con sus regiones seleccionadas. La captura copiada siempre incluye ambos.",
            "`Command+Enter` / `Alt+Enter` finaliza la sesión y copia según la opción Al finalizar.",
            "`Alt+Shift+P` muestra u oculta la barra sin cancelar la sesión, y puedes reasignarlo en `chrome://extensions/shortcuts`. Los atajos del navegador quedan inertes en páginas `chrome://`, en la Chrome Web Store y antes de que se inyecte el overlay.",
            "`G` empieza a grabar los pasos que das en la página. Vuelve a abrir Pinar, fija el resultado y copia con `Command+Enter` / `Alt+Enter` para adjuntar los pasos; pulsar `G` de nuevo descarta la grabación.",
          ],
        },
        {
          heading: "Comandos del navegador y el icono de la barra",
          paragraphs: [
            "La extensión registra tres comandos del navegador con atajos predeterminados: `Alt+Shift+P` muestra u oculta la barra de Pinar, `Alt+Shift+O` abre el espacio de trabajo de Pinar en una pestaña nueva, y `Alt+Shift+X` cierra la sesión sin copiar. Hacer clic en el icono de la extensión hace lo mismo que `Alt+Shift+P` en la pestaña actual.",
            "El menú contextual del icono ofrece tres elementos: “Abrir panel”, “Finalizar sesión” y “Cancelar sesión”. Los dos elementos de sesión solo funcionan mientras una sesión está activa. Mientras una sesión se ejecuta, el distintivo del icono muestra “on” hasta que se guarda el primer pin, y la cantidad de pins después.",
          ],
          bullets: [
            "Las asignaciones se pueden cambiar en la página de atajos de extensiones de Chrome; la pestaña Atajos de las opciones de la extensión lista cada comando del navegador con su asignación actual y abre esa página, junto a las teclas fijas del overlay.",
          ],
        },
        {
          heading: "Páginas con mucho foco",
          paragraphs: [
            "En sitios con trampas de foco agresivas, Pinar reintenta enfocar el compositor de comentarios un número limitado de veces y luego se detiene en lugar de congelar la pestaña. Haz clic directamente en el compositor si la página sigue robando el foco.",
          ],
        },
        {
          heading:
            "Detalles de la superposición, el icono y el recorrido del DOM",
          paragraphs: [
            "Los atajos de captura solo se poseen mientras la superposición está activa. El icono de la extensión alterna esa superposición; no borra pins. Pasar el puntero por la barra sin un borrador abierto la deja en pass-through para que aún puedas hacer clic o arrastrar la página de debajo. `Shift+Enter` inserta un salto de línea en el compositor, y los atajos de la página anfitriona escritos ahí se detienen para que no salgan del campo de comentario.",
            "`Arrow Up` sube al elemento padre y recuerda el hijo que dejaste, de modo que `Arrow Down` vuelve a ese nodo recordado cuando sigue siendo un hijo; si no, usa el primer hijo. En modo máscara, arrastra una región para ocultarla y haz clic en una máscara existente para restaurarla. El desplazamiento con teclado sigue funcionando en el documento, pero las teclas dirigidas a controles de página enfocados se bloquean para que no activen botones ni escriban en el formulario anfitrión.",
          ],
          bullets: [
            "`Command+Enter` / `Alt+Enter` guarda un borrador abierto y luego finaliza; sin comentario muestra “Escribe un comentario” en lugar de enviar un pin vacío.",
            "Después de `Escape` o de copiar, Pinar sigue poseyendo esa tecla física hasta keyup para que la página anfitriona no trate la misma pulsación como su propio cancel o submit.",
            "Un pin de área empieza solo después de que el puntero se mueva unos seis píxeles; un clic más corto sigue fijando el elemento bajo el puntero en lugar de abrir un rectángulo libre.",
          ],
        },
      ],
    },
    "capture-types": {
      title: "Capturas de elemento, área, página completa e iframe",
      summary:
        "Elige el modo de captura más pequeño que aún conserve el contexto que necesita quien revisa.",
      sections: [
        {
          heading: "Modos de selección",
          paragraphs: [
            "La captura de elemento registra una huella DOM resistente y la caja exacta. La captura de área cubre un rectángulo libre cuando ningún elemento por sí solo representa el comentario. La captura de página completa desplaza y une el documento. La captura de iframe conserva los límites de frame y los desplazamientos.",
          ],
          bullets: [
            "Prefiere un elemento cuando el agente deba identificar con precisión la propiedad del código.",
            "Prefiere un área para relaciones visuales entre varios elementos.",
          ],
        },
        {
          heading: "Clic, arrastre y apuntado a frames",
          paragraphs: [
            "Haz clic en un nodo, o pulsa `Enter` sobre el contorno actual, para abrir un pin de elemento. Arrastra un rectángulo de al menos seis píxeles para abrir un pin de área. La primera pulsación sobre un iframe o un elemento frame se ignora para que el documento interior de ese frame pueda tomar la selección.",
            "Los pins de elemento registran una huella, un selector y un camino DOM que une los frames antecesores con un delimitador de límite de frame. Los pins de área guardan el rectángulo y una etiqueta de tamaño en píxeles, sin localizador. El screenshot copiado sigue teselando alrededor de la unión de todos los pins, incluidos los colocados en frames hijos.",
          ],
          bullets: [
            "La barra de captura permanece en el frame superior; los frames hijos muestran solo marcadores y el compositor de comentarios.",
            "Si un frame padre no responde con su camino, el pin conserva solo el camino del documento interior.",
            "Los elementos fixed o sticky se marcan como anclados al viewport para que la reapertura no los trate como cajas desplazadas con el documento.",
          ],
        },
      ],
    },
    "pins-and-comments": {
      title: "Pins, comentarios y colores",
      summary:
        "Usa pins numerados como referencias estables entre el screenshot, el texto y el contexto estructurado.",
      sections: [
        {
          heading: "Una sola captura compartida",
          paragraphs: [
            "Cada insignia numerada del screenshot corresponde a un comentario y a un registro de pin. La paleta de color rotativa separa los marcadores cercanos sin cambiar su identidad.",
          ],
        },
        {
          heading: "Conservar la correlación",
          paragraphs: [
            "No reescribas `captureId` ni `pinId` al entregar el paquete a otra herramienta. Esos campos permiten que el espacio de trabajo, el visor, el resultado del agente y el historial de revisión se refieran a la misma captura.",
          ],
        },
        {
          heading: "Cómo se asignan números e identidades",
          paragraphs: [
            "Un pin se guarda solo cuando el comentario está recortado y no vacío. Los pins nuevos reciben un UUID, un número con base 1 según su orden en la captura y un color de la paleta de once muestras en ese número. Las insignias cercanas, por tanto, se distinguen a la vista sin cambiar la identidad que conservan.",
            "El contexto estructurado conserva `pinId` a partir del `pinId` o id existente. Cuando esos campos faltan, el analizador sintetiza `captureId`:pN a partir de la identidad de la captura y el número del pin. Las herramientas posteriores pueden entonces apuntar al mismo screenshot, comentario y fila de revisión.",
          ],
          bullets: [
            "Un compositor vacío no se puede copiar; el foco permanece en el campo hasta que exista un comentario.",
            "Al pasar el puntero por un marcador se previsualizan su número, comentario y la confianza actual del localizador en la página activa.",
            "Editar un pin existente actualiza solo su comentario; el id almacenado no cambia.",
          ],
        },
        {
          heading: "Estructura y evidencia técnica",
          paragraphs: [
            "Cada pin de elemento guarda además un snapshot de aquello a lo que apunta: el árbol HTML del elemento, los estilos computados que difieren de los valores por defecto del navegador, las fuentes e iconos que usa, y su padre y hermanos. La Vista previa renderiza los localizadores y las evidencias guardadas con el pin, mientras el snapshot completo permanece en la captura guardada y en el paquete completo de handoff. Los elementos grandes se recortan para respetar el límite de captura, y el Markdown de la sesión lo indica con un recuento de nodos truncado.",
            "“Evidencia técnica” lista hechos que la extensión observó en la página mientras fijabas pins: errores de consola, peticiones fallidas y el entorno (navegador, viewport, idioma). Cada elemento se clasifica como “Tras la interacción” cuando ocurrió después de tu último clic o pulsación, o como “Misma página” cuando solo comparte la página. Nada se infiere y no se gasta ningún crédito de IA; quita un elemento antes de compartir si no guarda relación.",
          ],
          bullets: [
            "Los pins de área no tienen estructura; usa un pin de elemento cuando el agente necesite contexto DOM y localizadores resistentes.",
            "El prompt compacto predeterminado conserva los localizadores, el comentario y las evidencias compactas; el snapshot del elemento viaja con el bloque pinar-visual-context del paquete completo y con el Markdown de la sesión, disponible por el enlace de contexto completo.",
          ],
        },
        {
          heading: "Editar la nota y los comentarios en el visor",
          paragraphs: [
            "La discusión del pin en el visor ofrece la nota original y los comentarios del hilo guardados para editarlos. Las reglas difieren entre el espacio de trabajo local y Pinar Cloud.",
            "El espacio de trabajo local no tiene inicio de sesión, por lo que cualquier nota y comentario guardado pueden editarse en el visor. En Pinar Cloud, el propietario de la sesión edita la nota, y un comentario humano solo lo edita la persona que lo escribió. Los comentarios de agente nunca son editables en el visor.",
          ],
          bullets: [
            "Una edición guarda sobre el texto almacenado y conserva la identidad, la autoría y la marca de tiempo del mensaje.",
          ],
        },
      ],
    },
    "full-page-capture": {
      title: "Capturar una página completa",
      summary:
        "Crea un screenshot largo mientras Pinar controla el desplazamiento, la escala y el contenido fijo repetido.",
      sections: [
        {
          heading: "Cómo funciona el ensamblado",
          paragraphs: [
            "Pinar planifica los fotogramas del viewport, recorre el documento, suprime temporalmente los elementos sticky o fixed repetidos, renderiza con el device pixel ratio y restaura la página después.",
          ],
        },
        {
          heading: "Cuando el resultado difiere",
          paragraphs: [
            "El contenido de carga diferida, los diseños animados, los frames de origen cruzado y las páginas que cambian al desplazarse pueden producir huecos o regiones no resueltas. Deja que la página se estabilice, reintenta o captura por separado el área afectada.",
          ],
        },
        {
          heading: "Teselas del viewport y restauración del diseño",
          paragraphs: [
            "Pinar planifica las posiciones de desplazamiento a partir de la unión de los límites de los pins más el relleno, y luego captura cada tesela PNG de la altura del viewport con la API de screenshot de la pestaña. Las teselas posteriores esperan un instante para que la página pueda pintar, y el lienzo compuesto usa el device pixel ratio inferido del ancho de la primera tesela frente al viewport CSS.",
            "Antes de la primera tesela, los nodos sticky y fixed se reescriben para que no se repitan en cada fotograma. Los estilos inline originales y la posición de desplazamiento se restauran aunque falle la composición. Las coordenadas de pins y máscaras se desplazan al origen de la captura antes de recortar la imagen.",
          ],
          bullets: [
            "Los nodos fixed pasan a posicionarse de forma absoluta en la caja medida, con las transforms limpiadas para que el screenshot no los desplace dos veces.",
            "Los nodos sticky pasan a posicionarse de forma relativa durante el pase de captura.",
            "El desplazamiento de teselas usa scroll-behavior instantáneo para que el documento no se anime entre fotogramas.",
          ],
        },
      ],
    },
    "smart-selection": {
      title: "Localizadores inteligentes y selección del DOM",
      summary:
        "Comprende cómo un pin identifica un elemento mientras anotas una página que cambia.",
      sections: [
        {
          heading: "Huellas resistentes",
          paragraphs: [
            "Un pin de elemento combina selector estable, ruta DOM, etiqueta, id, nombre, test id, rol, clases, texto, rótulo y geometría en vez de confiar en una sola ruta frágil.",
          ],
        },
        {
          heading: "Confianza en la página activa",
          paragraphs: [
            "Mientras el overlay de anotación está abierto, Pinar vuelve a evaluar el selector y la estructura para que los marcadores sigan a los elementos que se mueven.",
          ],
          bullets: [
            "Las clases que parecen generadas se excluyen de la huella.",
            "Los frames de otro origen que no pueden leerse quedan sin resolver en vez de adivinarse.",
            "Los ids únicos y test ids tienen prioridad cuando identifican un solo elemento.",
            "Se guarda una ruta DOM estructural cuando ningún atributo estable es único.",
            "Los pines de área usan su geometría y no simulan identificar un elemento DOM.",
          ],
        },
      ],
    },
    "privacy-masks": {
      title: "Enmascarar áreas sensibles",
      summary:
        "Oscurece regiones visuales antes de que el screenshot se serialice o se suba.",
      sections: [
        {
          heading: "Dibujar una máscara",
          paragraphs: [
            "Pulsa M mientras el modo de captura está activo y arrastra sobre la región sensible. Las máscaras de usuario se aplican a la imagen capturada antes del almacenamiento; elimina una máscara equivocada antes de copiar.",
          ],
        },
        {
          heading: "Las máscaras complementan la redacción",
          paragraphs: [
            "La sanitización automática cubre campos DOM sensibles conocidos y partes de URL. Las máscaras manuales cubren contenido visual que el software no puede clasificar con fiabilidad, como gráficos, avatares o datos renderizados en canvas.",
          ],
        },
        {
          heading: "Cómo llegan las máscaras a la imagen almacenada",
          paragraphs: [
            "El dibujo de máscaras no está disponible mientras hay un borrador de comentario abierto. Un arrastre válido guarda una máscara de usuario en coordenadas del documento para que siga el desplazamiento de la página, y hacer clic en esa superposición la elimina. Las cajas de campo automáticas del análisis de privacidad se combinan con esos rectángulos de usuario antes de copiar.",
            "Las regiones combinadas viajan con el mensaje de captura para pintarse sobre el screenshot antes del portapapeles o el almacenamiento. Una sanitización aparte sigue redactando secretos conocidos en URLs, valores de campo y texto de pins; las máscaras cubren píxeles que esas reglas de cadena no pueden clasificar.",
          ],
          bullets: [
            "Las máscaras de usuario usan un id único y una categoría manual para poder eliminarse con independencia de las cajas automáticas.",
            "Las máscaras de campo automáticas se descartan en lugar de eliminarse, de modo que análisis posteriores aún pueden informar del campo subyacente.",
            "`Escape` sale del dibujo de máscaras sin descartar los pins ya colocados en la página.",
          ],
        },
      ],
    },
    "copy-and-view": {
      title: "Copiar y ver una sesión",
      summary:
        "Revisa todas las capturas y anotaciones de una sesión guardada en un único registro del espacio de trabajo.",
      sections: [
        {
          heading: "Controles del visor",
          paragraphs: [
            "El visor de sesión permite desplazar, aplicar zoom con la rueda anclado al cursor, usar doble clic y ajustar de 50 % a 800 %. Seleccionar un pin abre un diálogo de detalles con el hilo de comentarios y una Vista previa que renderiza el Markdown guardado del pin y las evidencias técnicas capturadas.",
          ],
          bullets: [
            "Abre el screenshot de la captura en una pestaña nueva desde el diálogo del pin, o copia el Markdown de la sesión desde el visor.",
            "Usa el enlace de la página original para comprobar el sitio actual por separado.",
            "La Vista previa renderiza el Markdown guardado del pin; la sección de evidencias técnicas aparece solo cuando la captura guardó evidencias.",
            "Una sesión agrupada mantiene todas las capturas en el mismo lienzo de desplazamiento y zoom.",
            "El enlace de la página original se abre por separado sin cambiar la sesión guardada.",
          ],
        },
        {
          heading: "Copiar desde el visor",
          paragraphs: [
            "Copiar prompt escribe el paquete Markdown correlacionado de toda la sesión agrupada. Abrir prompt *.md abre el Markdown público cuando está disponible el uso compartido.",
          ],
        },
      ],
    },
    "send-to-agent": {
      title: "Enviar contexto visual a un agente",
      summary:
        "Pega el paquete completo de Pinar para que el agente vea juntos el comentario, el destino, la geometría y la imagen compartida.",
      sections: [
        {
          heading: "Qué pegar",
          paragraphs: [
            "Pinar escribe Markdown plano y HTML en el portapapeles. El texto incluye anotaciones legibles más un bloque JSON pinar-visual-context delimitado. Pega ambos como una unidad; el bloque estructurado es la fuente de verdad legible por máquina.",
          ],
        },
        {
          heading: "Screenshot y avisos",
          paragraphs: [
            "Si el paquete lista una ruta absoluta de Screenshot, el agente local debe abrir esa única imagen; las insignias numeradas son superposiciones. Avisos como `screenshot_missing`, `helper_unavailable` o `viewer_unavailable` describen una entrega degradada, pero no invalidan los comentarios ni el contexto DOM.",
          ],
        },
        {
          heading: "Cómo entregar el paquete copiado a un agente",
          paragraphs: [
            "La extensión de Chrome nunca escribe en el compositor del agente. En modo Prompt, después de `Command+Enter` / `Alt+Enter`, pega tú mismo el portapapeles en Cursor, Claude, Codex o Grok. El texto empieza diciendo que las notas de los pins pueden pedir un cambio o una explicación, y tratar el selector y el camino DOM como localizadores complementarios, seguidas de un bloque JSON pinar-visual-context delimitado. Si se incluye una URL de Viewer, recupérala solo cuando esos detalles no basten. En modo Enlace, el agente recibe solo el enlace de la sesión y necesita acceso a ese `.md` (los enlaces de Pinar Cloud son privados y requieren API key o MCP); No solo guarda.",
            "Trata `captureId` y `pinId` como identidad, no como etiquetas a reescribir. Visual Context actualmente codifica schemaVersion 1; parseVisualCapture rechaza un `captureId` ausente y cualquier schemaVersion distinto de 1 o el legado 0. Sigue solo lo que describen los pins. Si la persona nunca pegó, pídele que copie de nuevo desde Pinar en lugar de reconstruir pins de memoria.",
          ],
          bullets: [
            "Pega el portapapeles entero en el agente; no reescribas comentarios ni inventes un `captureId` nuevo.",
            "Confirma que el texto pegado aún contiene un cierre de cerca pinar-visual-context antes de empezar a editar código.",
            "Si no se pegó nada, pide `Command+Enter` / `Alt+Enter` en Pinar y sigue solo las notas de los pins.",
          ],
        },
        {
          heading: "Deja que un agente trabaje con Pinar a través de MCP",
          paragraphs: [
            "Pinar también expone sus sesiones guardadas a través del Model Context Protocol. Un cliente MCP puede listar proyectos, colecciones, lotes, sesiones, pins y comentarios de pins, y puede crearlos, comentarlos, renombrarlos, moverlos, reordenarlos y eliminarlos.",
            "El servicio Pinar local expone MCP en tu propio equipo sin cuenta, inicio de sesión ni clave de API. Pinar Cloud requiere una clave de API con los ámbitos necesarios, y el ámbito de recursos de la clave limita lo que el agente puede leer, comentar o modificar.",
            "Consulta [Enviar contexto visual a un agente](/help/agents/send-to-agent).",
          ],
          bullets: [
            "Una sesión creada por un agente guarda los metadatos de la página sin captura, y un pin de agente guarda el comentario con un localizador opcional en lugar de una geometría medida.",
            "MCP no rehidrata ni sincroniza el borrador en el navegador; la extensión sigue siendo quien escribe el borrador activo, y un guardado explícito posterior reemplaza la sesión guardada con el mismo id.",
            "Compartir sigue siendo explícito: publica un share desde el espacio de trabajo, o deja que un agente con el ámbito para modificar recursos compartidos lo publique o lo revogue.",
          ],
        },
        {
          heading: "Conectar un agente a la aplicación local",
          paragraphs: [
            "La aplicación local de Pinar ofrece la misma superficie Model Context Protocol a los agentes que se ejecutan en el mismo equipo, y es abierta por diseño: no interviene ninguna cuenta, inicio de sesión ni clave de API. Consulta [Enviar contexto visual a un agente](/help/agents/send-to-agent).",
            "De forma predeterminada, el catálogo MCP local solo muestra `pinar.search` para descubrir las API de lectura y escritura y `pinar.execute` para llamarlas desde un script. Cada ejecución admite hasta 50 intentos de escritura. Las escrituras son inmediatas y no son transaccionales. Configura `PINAR_MCP_CODE_MODE=off` en el entorno del servidor local para restaurar el catálogo clásico con herramientas que se pueden llamar individualmente.",
            "Las herramientas de listado paginan sus resultados, hasta 50 elementos por página, para que un agente recorra un espacio de trabajo grande una página a la vez. Las herramientas de reordenación esperan la lista completa de elementos y rechazan una parcial antes de que se mueva nada. Consulta [Enviar contexto visual a un agente](/help/agents/send-to-agent).",
          ],
          bullets: [
            "Como la conexión es local, el agente solo trabaja con las capturas almacenadas en este equipo y nunca necesita Pinar Cloud.",
            "La mayor parte de la superficie de herramientas de la nube está disponible localmente; los extras de la nube incluyen la administración de claves de API, recursos compartidos, preferencias y colaboradores.",
          ],
        },
        {
          heading: "Crear y gestionar claves de API",
          paragraphs: [
            "Las cuentas Pro pueden crear claves de API en Pinar Cloud desde Configuración → “Claves de API”. Dale un nombre y elige “Sin caducidad” o cualquier fecha futura, sin límite de 90 días. Elige los ámbitos: “Lectura” consulta contenido; “Gestionar contenido” también permite modificarlo; “Completo” incluye todos los ámbitos salvo crear y revocar claves hijas; “Personalizado” permite elegir Leer y Modificar para proyectos, colecciones, lotes, sesiones, pines, comentarios, recursos compartidos, colaboradores, preferencias y claves de API.",
            "Una clave puede abarcar toda la cuenta o un proyecto, colección, sesión o lote. Las claves limitadas a un recurso solo permiten leer contenido. En Personalizado, marcar Modificar también marca Leer; desmarcar Leer desmarca Modificar. Las claves antiguas conservan el acceso que ya tenían.",
            "Copia la clave antes de cerrar el diálogo: el secreto aparece una sola vez y no puede recuperarse. La lista muestra ámbitos, recurso, caducidad, último uso y la clave de origen cuando corresponde. El Historial muestra creaciones y revocaciones y permite cargar más eventos. Revocar termina el acceso de inmediato; las solicitudes de recursos fuera del alcance de la clave reciben una respuesta de recurso inexistente.",
            "Solo Personalizado permite autorizar la creación y revocación de claves hijas mediante MCP. Cada clave puede tener hasta cinco hijas activas, con ámbitos contenidos en los suyos y una caducidad que no supere la suya. Cada cuenta tiene hasta 20 claves activas, incluidas las hijas. Las hijas no pueden crear otras claves. Revocar la clave de origen también revoca sus hijas. El secreto de cada hija aparece una vez; el historial solo registra creación y revocación.",
            "Con los ámbitos adecuados, un agente por MCP puede consultar recursos compartidos, leer y modificar preferencias y listar, invitar o revocar colaboradores de colecciones propias. La aplicación y MCP comparten el límite de 20 invitaciones por hora por cuenta; solo la persona invitada puede aceptar. El asistente web consulta recursos compartidos, preferencias y colaboradores, pero no administra claves, no invita ni revoca colaboradores y aún no modifica preferencias. Consulta [Enviar contexto visual a un agente](/help/agents/send-to-agent).",
            "Cuando el modo de código está habilitado en Pinar Cloud, los scripts de MCP realizan cambios mediante pinar.execute dentro de los ámbitos de la clave de API, y el servidor registra esas llamadas.",
          ],
          bullets: [
            "Dale a cada agente o automatización su propia clave, para que revocar una no perturbe a las otras.",
            "Las claves funcionan con clientes MCP que admiten cabeceras personalizadas y con la API REST y los enlaces privados de Markdown; el panel “Claves de API” explica cómo se usa la clave.",
          ],
        },
      ],
    },
    "handoff-formats": {
      title: "Formatos y destinos de handoff",
      summary:
        "Elige contexto compacto o completo y una presentación específica por agente sin cambiar la identidad de la captura.",
      sections: [
        {
          heading: "Compacto y completo",
          paragraphs: [
            "El modo compact elimina ruido redundante de localizadores y geometría y conserva la correlación. El modo full conserva el payload íntegro. Una preferencia aparte incluye u omite screenshots; desactivarlos preserva metadatos, pins, localizadores, revisión y handoff, y evita almacenar la imagen. Los datos de imagen inline se eliminan de los payloads de texto para evitar prompts demasiado grandes. El diálogo Settings del espacio de trabajo sincroniza estas preferencias de entrega con el backend activo.",
          ],
        },
        {
          heading: "Adaptadores de agentes",
          paragraphs: [
            "Pinar puede adaptar el preámbulo y la forma del Markdown para Claude, Codex, Grok y otros destinos de agente de código compatibles. El contrato subyacente de `captureId`, `pinId` y visual-context permanece igual.",
          ],
        },
        {
          heading:
            "Elegir el modo de entrega en las opciones de la extensión antes de copiar",
          paragraphs: [
            "En las opciones de la extensión, un interruptor define handoffMode como full cuando está marcado y compact cuando no. compact es el valor predeterminado almacenado y conserva cada hecho útil una vez: `pinId`, comment, cssSelector, domPath e innerText, más box o coords solo en pins de área o pins sin localizador. full conserva la captura íntegra. Ambas proyecciones siguen eliminando URLs de screenshot data: del JSON; una imagen inline se guarda como URL nula y un aviso screenshot_inline para que el prompt se mantenga acotado.",
            "Haz clic en Save para que preferences:set escriba handoffMode e `includeScreenshot` en el backend activo y en chrome.storage.sync. Los valores desconocidos de handoffMode caen a compact; `includeScreenshot` por defecto es true. Los destinos de adaptador son cursor, claude, codex y grok: cada uno antepone su propio preámbulo, pero `captureId`, pinIds y comentarios permanecen idénticos. El interruptor copy-viewer-content se desactiva siempre que includeViewer está off.",
          ],
          bullets: [
            "Ajusta el interruptor compact/full y el de `includeScreenshot`, y haz clic en Save antes de la siguiente copia.",
            "Deja `includeScreenshot` activado salvo que quieras a propósito metadatos, pins, localizadores y handoff sin almacenamiento de imagen.",
            "Después de guardar, copia una vez y confirma que cada pegado de adaptador sigue compartiendo el mismo `captureId` y los mismos pinIds.",
          ],
        },
      ],
    },
    "ai-features": {
      title: "Funciones de IA y cómo probarlas",
      summary: "Prueba la transcripción por voz, convierte un flujo grabado del navegador en pasos escritos concisos y descubre dónde encaja el asistente.",
      sections: [
        {
          heading: "Pregunta al asistente",
          paragraphs: [
            "El asistente es un chat que responde preguntas sobre tus proyectos, sesiones y pins y los organiza cuando confirmas cada propuesta. La aplicación local lo ejecuta con la IA que configuraste; en Pinar Cloud forma parte de Pro y cada mensaje usa 3 créditos de IA. [Pregunta al asistente](/help/agents/assistant) explica cómo funciona.",
          ],
        },
        {
          heading: "Reproducción en Pinar Cloud",
          paragraphs: [
            "En Pinar Cloud, la reproducción está disponible para las cuentas autenticadas aptas, y cada generación de los pasos escritos usa 1 crédito de IA; una generación que falla devuelve el crédito. [Créditos de IA de Pinar Cloud para la voz y el asistente](/help/cloud/ai-credits) explica saldos y reembolsos.",
          ],
        },
        {
          heading: "Transcribe un comentario por voz",
          paragraphs: [
            "Inicia el comentario de un pin y elige el micrófono. Graba hasta 120 segundos y elige ■ para insertar la transcripción en el comentario. Revisa el texto y elige Añadir para guardar el pin; ✕ descarta la grabación. En Pinar Cloud, la transcripción por voz requiere una cuenta Pro y usa créditos de IA; la guía Créditos de IA de Pinar Cloud para la voz y el asistente explica los tramos de cobro y los reembolsos. En la aplicación local, la voz usa el modelo de transcripción definido en Configuración → Asistente de IA en tu propio endpoint compatible con OpenAI, sin créditos. La clave de API del endpoint debe permitir transcripción de audio.",
          ],
        },
        {
          heading: "Genera pasos escritos de reproducción",
          paragraphs: [
            "Abre la barra de captura y pulsa `G` para grabar. Usa la página, vuelve a abrir Pinar, añade un pin y termina con `Command+Enter` en macOS o `Alt+Enter` en Windows y Linux. La extensión registra navegación, clics, valores escritos, teclas y desplazamientos relevantes; los valores sensibles permanecen ocultos.",
            "Abre la sesión guardada. Reproducción muestra la línea temporal sin procesar, que puedes editar antes de elegir Generar pasos escritos. La IA convierte esa línea y los comentarios de los pines en instrucciones concisas, guardadas con la sesión e incluidas en la entrega a tu agente local.",
          ],
          bullets: [
            "Edita o elimina eventos ruidosos de la línea temporal antes de generar.",
            "Revisa las instrucciones generadas antes de entregarlas a tu agente local.",
            "Deja que el agente local cree pruebas automatizadas específicas con el repositorio y sus convenciones en contexto.",
          ],
        },
        {
          heading: "Usar tu propia IA en la aplicación local",
          paragraphs: [
            "La aplicación local puede transcribir comentarios por voz, limpiarlos y ejecutar el asistente con una IA que tú proporciones en lugar de Pinar Cloud. Abre Configuración → Asistente de IA y elige un modo: “Desactivada” desactiva la IA, “IA local” usa un servidor en el mismo equipo, y “BYOK” conecta directamente a un proveedor remoto con tu propia clave. Ambos modos activos toman un endpoint compatible con OpenAI y el modelo exacto que expone, más un modelo opcional de transcripción: deja ese campo vacío para mantener la voz desactivada.",
            "Con “BYOK”, la clave de API se almacena en el almacén de credenciales de tu sistema operativo, no en las preferencias de Pinar. “Probar conexión” y “Guardar” comprueban el modelo y el modelo de transcripción antes de terminar. Si solo falla el modelo de transcripción, el mensaje dice por qué — por ejemplo, que la clave carece de permiso de audio — y guardar sigue funcionando para las funciones que no necesitan voz. Los comentarios por voz necesitan un endpoint que permita la transcripción de audio. Consulta [Funciones de IA y cómo probarlas](/help/agents/ai-features).",
          ],
          bullets: [
            "La transcripción de voz, la limpieza y el asistente en la aplicación local usan tu proveedor directamente y no consumen créditos de Pinar Cloud. La acción “Generar pasos escritos” del visor solo se ofrece en Pinar Cloud.",
            "Las peticiones van de la aplicación local solo a tu endpoint; nunca pasan por su cuenta a Pinar Cloud.",
          ],
        },
        {
          heading: "Limpiar la transcripción con IA",
          paragraphs: [
            "Por defecto, un comentario por voz grabado coloca la transcripción sin procesar en el pin. El interruptor “Limpiar la transcripción con IA” en las opciones de la extensión, en Captura → Entrega al agente — y el interruptor “Limpiar transcripciones de voz” en Configuración → “Uso de IA” en Pinar Cloud — envían la transcripción primero por el modelo de IA, para que el pin reciba el comentario que tú pretendías: se eliminan las muletillas y los falsos inicios, y el modelo puede añadir criterios de aceptación breves junto al comentario.",
            "Con el interruptor desactivado, la transcripción se usa directamente como comentario, hasta el límite de longitud del comentario, sin reescritura con IA. En la aplicación local, la limpieza usa el modelo que configuraste en Configuración → Asistente de IA. En Pinar Cloud se ejecuta con los mismos créditos de IA que ya usa la transcripción por voz.",
          ],
          bullets: [
            "El resultado se inserta directamente en el campo de comentario. Revisa el texto y elige Añadir para guardar el pin. La transcripción original también se copia al portapapeles; no se guarda por separado con el pin.",
            "La limpieza está desactivada por defecto. Actívala en las opciones de la extensión, en Captura → Entrega al agente para capturas locales, o en Configuración → “Uso de IA” para Pinar Cloud.",
          ],
        },
      ],
    },
    assistant: {
      title: "Pregunta al asistente",
      summary: "Pregunta en un chat sobre tus proyectos, sesiones y pins, y deja que el asistente los organice cuando confirmes cada cambio.",
      sections: [
        {
          heading: "Qué es el asistente",
          paragraphs: [
            "El asistente es un chat dentro de Pinar, en la aplicación local y en Pinar Cloud. Responde preguntas sobre tus proyectos, colecciones, sesiones, lotes y pins, incluido lo que aparece en la captura de pantalla de un pin.",
            "También puede organizar tu trabajo: crear, renombrar, mover y eliminar elementos, comentar en pins y concluirlos o reabrirlos. Siempre lo hace mediante una propuesta, y nada cambia hasta que la confirmas.",
          ],
        },
        {
          heading: "Abre el asistente",
          paragraphs: [
            "En el espacio de trabajo, elige el botón “Asistente” en la parte superior de la página para abrir el panel del chat. Escribe en “Pregunta al asistente…” y pulsa `Enter` para enviar; `Shift+Enter` empieza una línea nueva.",
            "Si la IA aún no está configurada en la aplicación local, el panel muestra “Abrir configuración de IA”. En Pinar Cloud sin Pro, muestra “Ver planes”.",
          ],
        },
        {
          heading: "Qué puedes preguntar",
          paragraphs: [
            "Pregunta con tus propias palabras sobre cualquier cosa que hayas capturado. Algunos ejemplos de preguntas y peticiones:",
          ],
          bullets: [
            "“¿Qué pins de la colección Checkout siguen abiertos?”",
            "“¿Qué aparece en la captura de pantalla del pin 3?”",
            "“Mueve las sesiones sobre el encabezado a la colección Design.”",
            "“Concluye el pin 2 y comenta que la corrección ya está publicada.”",
          ],
        },
        {
          heading: "Nada cambia hasta que confirmas",
          paragraphs: [
            "Cuando pides un cambio, el asistente responde con una tarjeta que lo describe. Nada cambia hasta que eliges “Confirmar”; elige “Rechazar” para descartarlo. Una tarjeta que espera demasiado caduca, y puedes volver a pedirlo.",
            "Algunas acciones se pueden deshacer desde la misma tarjeta: después de ejecutarse, la tarjeta muestra “Deshacer” y durante cuánto tiempo sigue disponible. Las acciones que no se pueden deshacer aparecen marcadas con “No se puede deshacer” antes de que confirmes.",
          ],
        },
        {
          heading: "En la aplicación local",
          paragraphs: [
            "La aplicación local usa la IA que configuraste en Configuración → Asistente de IA y no gasta créditos de Pinar. Sin un modelo de búsqueda semántica, el asistente busca en tus pins por su texto.",
          ],
        },
        {
          heading: "En Pinar Cloud: Pro y créditos",
          paragraphs: [
            "En Pinar Cloud, el asistente forma parte de Pro. Cada mensaje que envías usa 3 créditos de IA, y una respuesta que falla los devuelve. Confirmar o deshacer una propuesta no usa créditos.",
            "Son los mismos créditos que usa la transcripción por voz, y los paquetes de créditos solo se pueden comprar con Pro. [Créditos de IA de Pinar Cloud para la voz y el asistente](/help/cloud/ai-credits) explica los saldos y los reembolsos.",
          ],
        },
        {
          heading: "Deja que Pinar elija la colección",
          paragraphs: [
            "En Configuración → “Captura”, activa “Elegir la colección automáticamente”. Pinar elige entonces una colección para cada captura nueva entre las que ya tienes; si tiene dudas, la captura va a la “Bandeja de entrada”. Las capturas de un mismo lote se quedan juntas. La opción necesita la IA disponible. Si la opción sigue activada sin la IA disponible, las capturas nuevas van a la “Bandeja de entrada”; para elegir el destino a mano, desactiva la opción. En Pinar Cloud, cada captura cuya colección elige la IA usa 1 crédito de IA; la falla o el vencimiento del plazo lo devuelven, y sin saldo la IA no interviene y la captura va a la “Bandeja de entrada”. [Créditos de IA de Pinar Cloud para la voz y el asistente](/help/cloud/ai-credits) explica saldos y reembolsos.",
          ],
          bullets: [
            "Una sesión archivada así muestra una pequeña marca. Apunta a ella o dale el foco para leer “Archivada automáticamente. Muévela para corregirlo.”",
            "Si la colección no es la correcta, mueve la sesión a la adecuada. Eso corrige la elección y quita la marca.",
          ],
        },
        {
          heading: "Privacidad",
          paragraphs: [
            "Los comentarios y las capturas de pantalla que usa el asistente van al proveedor de IA que configuraste en la aplicación local, o a los proveedores de IA de Pinar en Pinar Cloud, donde la captura de pantalla también sirve para describir el pin y permitir buscarlo; [Dónde viven tus datos](/help/privacy/where-data-lives) da los detalles.",
          ],
        },
      ],
    },
    "closed-loop-review": {
      title: "Cerrar el ciclo de revisión del agente",
      summary:
        "Sigue lo que cambió un agente, verifícalo como humano y reabre solo cuando haga falta otra corrección.",
      sections: [
        {
          heading: "Retorno del agente",
          paragraphs: [
            "Un agente puede informar cada pin como changed, blocked, not applicable o not located, con un resumen, un motivo, archivos cambiados, commit y pull request. Una entrega repetida con la misma clave de idempotencia es segura; el contenido conflictivo bajo esa clave se rechaza.",
          ],
        },
        {
          heading: "Verificación humana",
          paragraphs: [
            "Un resultado changed pasa un pin open o reopened a listo para corrección. Solo un humano puede aceptar una corrección o reabrir un pin aceptado. Los agentes no pueden aceptar su propio trabajo, y las transiciones de estado no válidas se rechazan.",
          ],
          bullets: [
            "Flujo normal: abierto → listo para corrección → aceptado.",
            "Si la verificación falla: aceptado → reabierto → listo para corrección.",
          ],
        },
        {
          heading: "Registrar una ejecución y aceptarla como humano",
          paragraphs: [
            "Un agente informa el trabajo contra el `captureId` de la captura y cada `pinId`. Repite una entrega con la misma clave solo cuando el resultado no ha cambiado; un resumen, archivos o estado distintos necesitan una clave nueva. Los pins o capturas desconocidos se rechazan sin devolver comentarios privados.",
            "Una persona acepta una corrección o reabre un pin aceptado desde la interfaz de revisión. Los agentes no pueden aceptar su propio trabajo. Tras una reapertura humana, el reintento previsto es un segundo resultado changed. Deja las métricas anónimas de ciclo desactivadas salvo que te unas.",
          ],
          bullets: [
            "Publica un resultado changed para el mismo `captureId` y `pinId`, y confirma que el visor muestra el pin como listo para aceptar.",
            "Reutiliza una clave de entrega solo cuando el resultado es idéntico; genera una clave nueva cuando los archivos, el resumen o el estado hayan cambiado de verdad.",
            "Si la verificación falla, reabre como humano, publica un segundo resultado, acepta de nuevo y conserva los capture ids anterior y posterior.",
          ],
        },
      ],
    },
    "handoff-troubleshooting": {
      title: "Resolver avisos de copia y handoff",
      summary:
        "Recupérate de fallos del portapapeles, el helper, el screenshot o el visor sin perder las anotaciones.",
      sections: [
        {
          heading: "Recuperación del portapapeles",
          paragraphs: [
            "Pinar usa primero la API de portapapeles del navegador a través de un documento offscreen y cae a una selección de texto oculta cuando el permiso o el foco lo impiden. Si fallan todos los mecanismos de copia, se restaura la superposición para que pins y comentarios sigan siendo editables.",
          ],
        },
        {
          heading: "Degradado no significa sin correlación",
          paragraphs: [
            "`screenshot_missing` significa que la imagen no se pudo persistir. `helper_unavailable` significa que no se alcanzó el servicio local. `viewer_unavailable` significa que no se produjo una URL de visor. Continúa a partir del comentario, el camino DOM, el selector, las coordenadas del pin, `captureId` y `pinId`, y reintenta solo la capa que falta.",
          ],
        },
        {
          heading:
            "Recorrer el camino de copia cuando la barra informa de un fallo",
          paragraphs: [
            "La copia exige un comentario guardado y al menos un pin. La barra muestra “Guardando la sesión…”, oculta las superposiciones, captura el shot y pide al documento offscreen que escriba text/html y text/plain. El offscreen intenta primero navigator.clipboard.write y cae a un evento copy más execCommand. Si esa escritura no es ok, el content script aún intenta writePlainText sobre el payload plain devuelto: clipboard.writeText y luego una selección oculta en un textarea.",
            "Cuando fallan todos los caminos de copia, la página envía overlays:hidden con hidden false, muestra “Error al copiar” y deja los pins editables. Una copia correcta muestra “¡Copiado con éxito!”, o “¡Copiado con éxito!” más “sin captura”, “ayudante no disponible” o “sin visor”, y luego termina la sesión. Esos sufijos corresponden a `screenshot_missing`, `helper_unavailable` y `viewer_unavailable`. screenshot_inline no es uno de los avisos de handoff degradado. Un pegado sin una cerca pinar-visual-context cerrada no se puede analizar como JSON.",
          ],
          bullets: [
            "Si la barra dice “Escribe un comentario” o “Añade un pin”, termina ese pin y pulsa `Command+Enter` / `Alt+Enter` otra vez.",
            "Si aparece “Error al copiar”, confirma que los pins siguen en la página, concede el permiso de portapapeles si se pide y reintenta la copia.",
            "Lee el sufijo de “¡Copiado con éxito!”: “sin captura”, “ayudante no disponible” y “sin visor” nombran la capa que falta para reintentar sin descartar comentarios.",
          ],
        },
        {
          heading: "Mensajes al finalizar la sesión",
          paragraphs: [
            "Cuando finalizar falla porque el screenshot final no puede capturarse, la barra muestra uno de estos mensajes en lugar de un error genérico, y la sesión permanece en la página para un reintento. Cada mensaje nombra la causa y la solución:",
          ],
          bullets: [
            "“Un pin está fuera del área visible · llévalo al área visible e inténtalo de nuevo” — desplaza hasta que el elemento fijado sea visible y finaliza la sesión de nuevo.",
            "“La página cambió durante la captura · permanece en ella e inténtalo de nuevo” — finaliza de nuevo desde la página anotada sin salir de ella.",
            "“La pestaña anotada no estaba activa · vuelve a ella e inténtalo de nuevo” — vuelve a la pestaña anotada y finaliza de nuevo.",
            "“No se pudo capturar la pantalla · vuelve a la página anotada e inténtalo de nuevo” — vuelve a la página anotada y finaliza de nuevo.",
          ],
        },
      ],
    },
    "organize-projects": {
      title: "Organizar proyectos y sesiones",
      summary:
        "Mueve capturas sin perderlas y conserva Personal como reserva protegida.",
      sections: [
        {
          heading: "Proyectos y reserva",
          paragraphs: [
            "Los proyectos agrupan colecciones y sesiones. Personal es el proyecto predeterminado protegido e Inbox es su colección protegida. Eliminar otro proyecto asciende sus sesiones a la reserva en lugar de destruirlas.",
          ],
        },
        {
          heading: "Mover y ordenar",
          paragraphs: [
            "Arrastra sesiones entre colecciones para reordenarlas, o usa Mover a masivo para un conjunto seleccionado.",
          ],
        },
        {
          heading: "Confirmar dónde aterriza una sesión movida",
          paragraphs: [
            "Abre una colección para ver y cambiar el orden manual guardado arrastrando una sesión sobre su vecina. Cuando no hay ninguna colección seleccionada, el listado ordena por fecha de creación en lugar de ese orden guardado.",
            "Un arrastre empieza en la tarjeta o la fila de tabla, no desde la búsqueda, las casillas ni el menú de acciones (`data-no-dnd`). Si la sesión arrastrada ya está seleccionada junto con otras, viajan con ella todos los ids seleccionados; si no, solo se mueve esa sesión. Mover a pide un proyecto y luego una colección en el árbol aplanado de ese proyecto; cambiar de proyecto limpia el campo de colección, y un proyecto sin colecciones queda desactivado. La sesión se añade en la siguiente posición del destino. Eliminar Personal se rechaza; eliminar otro proyecto añade sus sesiones a Inbox en el orden existente y quita las colecciones de ese proyecto.",
          ],
          bullets: [
            "Para cambiar el orden dentro de una colección, arrastra una sesión sobre su vecina.",
            "Para mover varias sesiones, selecciónalas primero y luego arrastra cualquier tarjeta seleccionada o abre Mover a; arrastrar una tarjeta no seleccionada mueve solo esa sesión.",
            "Tras eliminar un proyecto que no sea Personal, abre Personal / Inbox y recorre el final de la lista en busca de las sesiones añadidas antes de volver a archivarlas.",
          ],
        },
      ],
    },
    "nested-collections": {
      title: "Usar colecciones anidadas",
      summary:
        "Construye una jerarquía dentro de cada proyecto y reorganízala sin aplanar las relaciones hijas.",
      sections: [
        {
          heading: "Árbol de colecciones",
          paragraphs: [
            "Las colecciones pueden tener colecciones padre e hijas. Arrastrar una rama conserva la profundidad y las relaciones descendientes al moverla dentro del mismo árbol de proyecto. Se rechazan los ciclos, los padres desconocidos y el anidado bajo un contenedor protegido. Eliminar un padre asciende sus colecciones hijas al nivel del padre en su orden existente.",
          ],
        },
        {
          heading: "Destinos desde la captura",
          paragraphs: [
            "La extensión puede apuntar a un proyecto o una colección antes de guardar en la nube. Si un destino seleccionado ya no está disponible, la reserva protegida Personal/Inbox mantiene la sesión accesible.",
          ],
        },
        {
          heading: "Indentar una rama y luego verificar el padre",
          paragraphs: [
            "Al arrastrar una colección, el desplazamiento horizontal se mide en pasos de sangría de 18 píxeles. La profundidad proyectada se limita para que no pueda ir más hondo que un nivel bajo el hermano anterior ni más superficial que el hermano siguiente. Soltar una rama sobre uno de sus descendientes se ignora y el árbol no se mueve. Las colecciones protegidas permanecen en profundidad 0, y la lista ordenable trata a los hijos de una colección protegida como raíces para que no puedan seguir anidados bajo ese contenedor protegido.",
            "En el selector de destino de la extensión, `destination:get` devuelve un CaptureDestination (`projectId` y `collectionId`) más el árbol del proyecto, con las colecciones anidadas sangradas 16 píxeles por profundidad. Cambiar de proyecto guarda de inmediato la colección protegida de ese proyecto si existe, o si no su primera colección. Si `destination:set` falla, la página de opciones muestra el error de destino no disponible y recarga `destination:get` para que una colección ausente no siga seleccionada. Un árbol vacío muestra un marcador Inbox desactivado.",
          ],
          bullets: [
            "Arrastra una colección a la derecha para anidarla bajo el hermano anterior, o a la izquierda hacia la raíz; si el soltado se rechaza, la lista parentId no cambia.",
            "Contrae un padre solo cuando necesites una barra lateral más corta; los descendientes ocultos permanecen en el árbol y siguen moviéndose con la rama arrastrada.",
            "Tras un error al guardar el destino, vuelve a abrir las opciones de la extensión y confirma que el proyecto y la colección coinciden con una entrada viva del árbol antes de la siguiente captura en la nube.",
          ],
        },
      ],
    },
    "find-manage-share": {
      title: "Buscar, gestionar y compartir sesiones",
      summary:
        "Busca en todos los campos útiles, filtra el trabajo de revisión, actúa en lote y publica solo lo que pretendes.",
      sections: [
        {
          heading: "Búsqueda y vistas",
          paragraphs: [
            "La búsqueda coincide con el título de la página, la URL, la descripción, los comentarios de pins y los selectores CSS. Los filtros de recuento de pins y de estado de revisión se pueden combinar. Cambia entre cuadrícula de tarjetas y tabla; la tabla ofrece 15, 30, 60 o 100 filas por página y recuerda la vista en local.",
          ],
        },
        {
          heading: "Acciones masivas y de uso compartido",
          paragraphs: [
            "Selecciona sesiones en cualquiera de las vistas para moverlas o eliminarlas juntas. Eliminar una sesión es permanente: quita el screenshot más las ejecuciones del agente, los resultados de pins, las revisiones y los eventos de revisión. Los visores públicos de sesiones, proyectos y colecciones son no listados, no controlados por acceso; cualquiera con un enlace vivo puede abrir uno. Los visores agregados pueden copiar Markdown combinado de todas las sesiones incluidas.",
          ],
        },
        {
          heading: "Combinar filtros y luego copiar el Markdown público",
          paragraphs: [
            "La búsqueda recorta espacios y coincide como subcadena sin distinguir mayúsculas. Una consulta de solo espacios deja elegibles todas las sesiones hasta que los filtros de recuento de pins o de estado de revisión las excluyan. Las casillas de recuento de pins son cubos de 1, 2–5 y 6 o más; una sesión debe coincidir con al menos un cubo seleccionado. Los filtros de estado de revisión se aplican contra reviewCounts almacenados; si esos recuentos faltan, cada pin se trata como open. Cambiar la búsqueda, cualquiera de los filtros, la colección o el proyecto restablece la paginación a la primera página.",
            "Seleccionar todo en la cuadrícula se aplica solo a la página actual de tarjetas; seleccionar todo en la tabla usa la página actual de la tabla. La elección de cuadrícula o tabla se recuerda en este navegador. La eliminación masiva pide confirmación y luego quita cada sesión seleccionada. Un visor público de proyecto o colección copia Markdown combinado desde la página de uso compartido. Si ese uso compartido ya no existe, el visor muestra un estado de no encontrado en lugar de una lista.",
          ],
          bullets: [
            "Tras aplicar la búsqueda o los filtros, confirma que la paginación saltó a la página 1 para no leer una página obsoleta de un resultado anterior.",
            "Usa Mover a o Eliminar de la barra masiva solo cuando las casillas coincidan con las sesiones que pretendes; Borrar selección vacía el conjunto sin cambiar el almacenamiento.",
            "En un visor agregado, Copiar Markdown debe pegar un encabezado, una URL de visor `/p/` o `/c/` y luego cada sesión como un encabezado `/v/{id}` con Page, Markdown, Screenshot opcional y comentarios de pins numerados; si la copia falla con Unable to load Markdown, abre la misma URL `.md` en el navegador.",
          ],
        },
      ],
    },
    "account-and-sign-in": {
      title: "Cuenta y acceso sin contraseña",
      summary:
        "Conecta la extensión, abre el espacio de trabajo web y entiende la caducidad de códigos y sesiones.",
      sections: [
        {
          heading: "Código por correo para Free y Pro",
          paragraphs: [
            "Crea tu cuenta en pinar.dev con tu correo. El código de seis dígitos caduca en diez minutos y se bloquea tras cinco intentos incorrectos, y la nueva cuenta Free solo se crea después de confirmar el código. La extensión inicia sesión solo en una cuenta existente: si la dirección aún no tiene cuenta, te pide crearla primero en el sitio web de Pinar. Los proveedores temporales se bloquean para cuentas nuevas; se aceptan dominios propios.",
          ],
        },
        {
          heading: "Sesiones",
          paragraphs: [
            "Las sesiones web duran 30 días y los dispositivos de extensión autenticados, 180 días. Los códigos caducan por seguridad.",
          ],
        },
        {
          heading: "Iniciar sesión desde la pestaña Preferencias de la extensión",
          paragraphs: [
            "Abre las opciones de la extensión y quédate en la pestaña Preferencias. Elige Servidor Remoto como almacenamiento, introduce tu correo, solicita un código e introduce el código recibido para conectar esta extensión a tu cuenta. Las capturas de una instalación anónima anterior se trasladan a la cuenta al verificar.",
            "La solicitud muestra la misma respuesta para direcciones desconocidas o bloqueadas, sin revelar si existe una cuenta. Cerrar sesión termina la sesión actual de la extensión.",
          ],
          bullets: [
            "Si no llega ningún correo, espera antes de reintentar; los códigos caducan y demasiados intentos se retrasan.",
            "Usa un código actual recibido por correo.",
            "Usa Salir en la pestaña Preferencias de la extensión, o en el menú de cuenta de la web, cuando necesites terminar de inmediato la sesión actual de la extensión o de la web.",
          ],
        },
      ],
    },
    "plans-and-billing": {
      title: "Free, Pro y facturación",
      summary:
        "Compara los derechos del producto, gestiona una suscripción y trata la página de precios como la fuente actual de precios.",
      sections: [
        {
          heading: "Forma del plan",
          paragraphs: [
            "La aplicación local y un servidor self-hosted siguen siendo gratuitos. Pinar Cloud alojado sigue la oferta actual y la elegibilidad de esa cuenta: una cuenta nueva puede recibir una evaluación temporal, y una cuenta anterior puede conservar la elegibilidad heredada. No hay un plazo único para todas las cuentas. Pro es un plan anual de pago, con 2 GB y una concesión única de 500 créditos de IA en la primera suscripción de la cuenta. En Pinar Cloud, la transcripción de voz sigue siendo un beneficio de Pro; la aplicación local puede transcribir voz con tu propio endpoint de IA. La página Planes y los derechos de la cuenta muestran la oferta y la cuota que valen ahora. Las capturas ya guardadas en la nube siguen sujetas a retención y exportación.",
          ],
        },
        {
          heading: "Facturación y disponibilidad",
          paragraphs: [
            "Los precios regionales en BRL o globales en USD y las ofertas actuales pertenecen a la página Planes. El portal de clientes de Stripe gestiona cambios de plan, cancelación, métodos de pago y facturas.",
          ],
        },
        {
          heading:
            "Iniciar Checkout con las políticas vigentes y la moneda correcta",
          paragraphs: [
            "Pagar en Planes acepta los Términos, la Política de privacidad y el Uso aceptable vigentes. Brasil usa precios en BRL; otros países usan USD.",
            "Tras un pago correcto, la oferta se concede en la cuenta con sesión iniciada y vuelves al espacio de trabajo. El portal de facturación está disponible después de un checkout de pago. Cuando termina una suscripción Pro, esas sesiones en la nube entran en una ventana de recuperación.",
          ],
          bullets: [
            "Continuar un checkout de pago en Planes acepta las versiones vigentes de las políticas.",
            "Los beneficios Pro requieren una suscripción activa; comprar un complemento no activa Pro.",
            "Si Manage subscription no está disponible, termina primero un Checkout de pago y luego ábrelo desde una cuenta con sesión iniciada.",
          ],
        },
        {
          heading: "Cuando termina una evaluación",
          paragraphs: [
            "Cuando termina una evaluación temporal, las nuevas capturas en Pinar Cloud se pausan hasta que la cuenta se suscribe. Las capturas ya almacenadas permanecen disponibles y siguen sujetas a retención y exportación, como se describe en Almacenamiento, retención y recuperación.",
          ],
        },
      ],
    },
    "ai-credits": {
      title: "Créditos de IA de Pinar Cloud para la voz y el asistente",
      summary: "Conoce cómo la voz, el asistente, la reproducción y la elección automática de la colección gastan créditos de Pinar Cloud, cuándo se devuelven y cómo comprar más.",
      sections: [
        {
          heading: "Qué usa créditos",
          paragraphs: [
            "En Pinar Cloud, la transcripción por voz y el asistente usan créditos de IA. Una grabación de voz de hasta 60 segundos reserva 1 crédito; de 61 a 120 segundos reserva 2. Si tiene éxito, la reserva se consume. Una transcripción fallida la reembolsa y una reserva sin liquidar durante más de cinco minutos se reembolsa automáticamente.",
            "Cada mensaje que envías al asistente en Pinar Cloud usa 3 créditos, y una respuesta que falla los devuelve. Confirmar o deshacer una propuesta no usa créditos. En la aplicación local, el asistente usa la IA que configuraste y ningún crédito de Pinar.",
            "En Pinar Cloud, generar los pasos escritos de reproducción usa 1 crédito de IA por generación, y una generación que falla lo devuelve.",
            "Con la elección automática de la colección activada, cada captura cuya colección elige la IA usa 1 crédito, incluso cuando la elección es la “Bandeja de entrada”; la falla o el vencimiento del plazo lo devuelven, y sin saldo la IA no interviene y la captura va a la “Bandeja de entrada”.",
          ],
        },
        {
          heading: "Saldos",
          paragraphs: [
            "La primera suscripción Pro de la cuenta concede 500 créditos una sola vez. Renovar, cancelar y reactivar o cambiar de plan no los vuelve a conceder. Los paquetes comprados de Pinar Cloud añaden 500 créditos, duran hasta 12 meses y solo se pueden comprar con Pro. La voz, el asistente, la reproducción y la elección automática de la colección usan el mismo saldo.",
          ],
        },
        {
          heading: "Reintenta una petición y consulta el historial",
          paragraphs: [
            "En Pinar Cloud, si ya hay una transcripción en curso, espera a que termine en lugar de enviar la grabación otra vez. Las peticiones fallidas reembolsan la reserva cuando es posible. Si el saldo es demasiado bajo, la extensión conserva el comentario escrito e informa que hacen falta más créditos.",
            "Se usa primero el saldo que caduca antes. El menú de cuenta muestra los créditos restantes; no hay recarga mensual ni anual.",
          ],
          bullets: [
            "Si ya hay una transcripción en curso, espera a que termine en lugar de enviar la misma grabación otra vez.",
            "Si una reserva caduca o se reembolsa, graba o envía de nuevo el comentario por voz.",
            "Si falla una respuesta del asistente, sus créditos vuelven; envía el mensaje otra vez cuando quieras.",
            "Si el espacio de trabajo muestra cero créditos, comprueba el saldo antes de comprar otro paquete de 500 créditos.",
            "Si envías demasiadas peticiones de IA dentro de un minuto, la petición se rechaza temporalmente; espera un minuto e inténtalo de nuevo.",
          ],
        },
      ],
    },
    "storage-and-retention": {
      title: "Almacenamiento, retención y recuperación",
      summary:
        "Entiende las cuotas, los complementos que caducan, las subidas bloqueadas y la ventana de recuperación.",
      sections: [
        {
          heading: "Cuota y complementos",
          paragraphs: [
            "La cuota en la nube alojada es el almacenamiento que la cuenta autenticada incluye ahora, más cualquier complemento todavía activo. Pro incluye 2 GB. Los complementos de 1 GB y 5 GB duran 12 meses. Si uno vence por encima de la cuota, se pausan las cargas; el excedente tiene 30 días de gracia y puede recuperarse hasta el día 90 antes de poder eliminarse. Comprar un complemento depende de la oferta actual; consulta la página Planes y los derechos de la cuenta.",
          ],
        },
        {
          heading: "Tras la caducidad del derecho",
          paragraphs: [
            "Si un derecho que caduca deja la cuenta por encima de la cuota, Pinar concede un periodo de gracia de 30 días seguido de acceso de recuperación hasta el día 90. Después, el exceso de datos pasa a ser elegible para limpieza. La eliminación automática no está habilitada ahora, así que la elegibilidad no es una promesa de eliminación inmediata.",
          ],
        },
        {
          heading:
            "Ajustar reemplazos a la cuota y usar el reloj de recuperación de 90 días",
          paragraphs: [
            "La cuota es el almacenamiento incluido de tu plan más cualquier complemento aún activo. Reemplazar un screenshot más grande por uno más pequeño puede tener éxito cuando una captura nueva no lo tendría. Las subidas se pausan cuando la cuenta está en o por encima de la cuota, también durante la gracia y la recuperación.",
            "Las sesiones ya almacenadas en una elegibilidad Free y no marcadas como permanentes pasan a ser elegibles para limpieza a los 30 días. El contenido de Pro por encima de la cuota de Free sigue la gracia de 30 días y la ventana de recuperación de 90 días tras terminar la elegibilidad de pago. El historial solo local de este equipo nunca se elimina de forma remota. La elegibilidad no es una promesa de retirada inmediata.",
          ],
          bullets: [
            "Cuando se pausen las capturas nuevas, libera espacio eliminando sesiones o reemplazando un screenshot pesado. Compra un complemento de doce meses de 1 GB o 5 GB solo cuando la página Planes y los derechos de la cuenta muestren esa compra.",
            "Si la cuenta está en gracia o recuperación, exporta lo que aún necesites antes del día 90; la elegibilidad solo marca el excedente, no elimina por sí misma.",
            "No esperes que desinstalar la app de escritorio borre objetos en la nube, ni que la nube borre el historial local de este equipo.",
          ],
        },
      ],
    },
    "sharing-links": {
      title: "Compartir sesiones, proyectos y colecciones",
      summary:
        "Usa visores no listados y proyecciones Markdown con las expectativas de privacidad correctas.",
      sections: [
        {
          heading: "Enlaces públicos no listados",
          paragraphs: [
            "Las sesiones, los proyectos y las colecciones de Pinar Cloud permanecen privados hasta que publicas un share: el Markdown privado solo se abre con tu cuenta o una clave autorizada. Un share publicado es un visor no listado para una sesión, un lote, un proyecto o una colección. Es público para cualquiera que tenga el enlace y no se indexa como navegación normal. No trates una URL no listada como autenticación para contenido sensible.",
          ],
        },
        {
          heading: "Colaborar en una colección",
          paragraphs: [
            "Colaborar en una colección lo ofrece Pinar Cloud a los propietarios Pro. Desde el menú de la colección, elige “Colaboradores” e invita a personas por correo con el botón “Invitar”. La pestaña lista a cada colaborador con el estado “Pendiente” o “Aceptado”, y “Revocar acceso” elimina uno.",
          ],
          bullets: [
            "Quien es invitado ve un aviso de “Invitaciones pendientes” en el espacio de trabajo. “Ver invitaciones” abre el diálogo “Invitaciones de colección”, donde “Aceptar invitación” acepta la invitación y “Abrir colección” abre la colección.",
            "Las colecciones aceptadas aparecen en la sección “Colecciones compartidas” de la barra lateral, con el nombre del propietario y la cantidad de sesiones.",
            "En el visor público de la colección, quien llega por invitación está marcado con un distintivo “Compartida contigo”.",
            "Una colección compartida se suspende mientras la suscripción Pro del propietario está inactiva. En la barra lateral entonces muestra un distintivo “Suspendida” y no puede abrirse, y la página de la colección muestra “Acceso a la colección suspendido” con una nota de que el acceso se reanuda automáticamente cuando Pro se restablece.",
          ],
        },
        {
          heading: "Markdown para agentes",
          paragraphs: [
            "La proyección .md de una sesión incluye metadatos, referencias de screenshot, localizadores, resultados del agente e historial de revisión. Las proyecciones de proyecto y colección combinan sus sesiones. Los datos compartidos caducados o no disponibles devuelven una respuesta de no encontrado en lugar de detalles privados de la cuenta.",
          ],
        },
        {
          heading: "Copiar la proyección Markdown pública y saber qué expone",
          paragraphs: [
            "Cada sesión, proyecto o colección tiene una página no listada y una copia Markdown. Copiar Markdown pone ese texto en el portapapeles, y cada tarjeta de sesión abre su propio visor. Un enlace ausente o no válido muestra una página de no encontrado en lugar del correo del propietario, el plan u otros campos de cuenta.",
            "El Markdown de sesión incluye el paquete de handoff más los resultados del agente y las revisiones de pins. El Markdown de proyecto y colección lista cada sesión anidada con URL de página, comentarios de pins, `pinId` y localizadores. Las líneas de screenshot aparecen solo cuando el propietario permite la entrega de screenshots. Cualquiera que pueda abrir el enlace puede copiar lo que ve, así que una URL no listada no es autorización.",
          ],
          bullets: [
            "Antes de enviar un enlace de proyecto o colección, abre Copiar Markdown una vez y comprueba que cada sesión anidada, comentario de pin y línea de screenshot es seguro de publicar.",
            "Desactiva la entrega de screenshots en la cuenta del propietario si el Markdown compartido debe dejar fuera las URLs de imagen.",
            "Si una ruta compartida muestra no encontrado, trata el enlace como desaparecido o no válido; esa página no añade detalles privados de cuenta.",
          ],
        },
      ],
    },
    "where-data-lives": {
      title: "Dónde viven tus datos",
      summary:
        "Separa archivos locales, persistencia en la nube, preferencias del navegador y proyecciones públicas.",
      sections: [
        {
          heading: "Límite local",
          paragraphs: [
            "Los screenshots y el historial locales permanecen en este equipo. Las preferencias del navegador como vista, idioma, tema y ajustes de entrega permanecen en este navegador salvo que una función con sesión iniciada las sincronice de forma explícita.",
          ],
        },
        {
          heading: "Límite en la nube",
          paragraphs: [
            "Los registros de cuenta en la nube, los metadatos de captura y las imágenes se almacenan en el servicio alojado. Stripe procesa la facturación y el servicio de correo envía códigos de acceso. La página Subprocesadores es la lista actual de roles de servicios externos.",
          ],
        },
        {
          heading: "Mover tus datos entre la aplicación local y Pinar Cloud",
          paragraphs: [
            "Configuración → Datos mueve capturas entre los dos almacenes. En la aplicación local, “Exportar datos” descarga un .zip con tus proyectos, colecciones, capturas y screenshots. En Pinar Cloud, “Importar desde la app local” recibe ese archivo: elígelo con “Elegir archivo”, sigue el progreso por sesión y detén en cualquier momento con “Cancelar importación”. Cuando la importación termina, Pinar informa el resultado, incluidas las importaciones parciales y los archivos que no son una exportación de Pinar.",
          ],
          bullets: [
            "Importar la misma exportación de nuevo actualiza lo ya importado en lugar de duplicarlo.",
            "Consulta [Dónde viven tus datos](/help/privacy/where-data-lives).",
          ],
        },
        {
          heading: "Confirmar qué almacén guarda realmente cada captura",
          paragraphs: [
            "Los screenshots locales se almacenan como archivos PNG y el historial de sesiones permanece en este equipo. El tema es una preferencia solo del navegador en la pestaña Interface. El idioma y los interruptores de entrega de Capture viven en el mismo diálogo de ajustes; una cuenta en la nube con sesión iniciada puede conservar esas opciones de entrega en el espacio de trabajo alojado.",
            "Las capturas alojadas guardan metadatos e imágenes en el servicio en la nube. Los visores no listados y las copias Markdown están disponibles sin una sesión del espacio de trabajo. Los códigos de acceso por correo caducan y el formulario no revela si existe una cuenta. La página Subprocesadores nombra a los proveedores alojados actuales, y Pinar no recibe los datos completos de la tarjeta. Las versiones vigentes de las políticas se publican en las páginas legales.",
          ],
          bullets: [
            "Si el historial local no puede abrirse, Pinar recupera un catálogo usable en este equipo en lugar de cerrarse de golpe.",
            "Abre un screenshot alojado desde su página de uso compartido o el visor Markdown; una imagen ausente muestra no encontrado en lugar de detalles de cuenta.",
            "En ajustes, confirma el tema de Interface en local y luego distingue los interruptores de entrega de Capture de las opciones de entrega sincronizadas en la nube cuando hay sesión iniciada.",
          ],
        },
      ],
    },
    "automatic-sanitization": {
      title: "Sanitización automática",
      summary:
        "Consulta qué datos de URL, DOM, credenciales e imagen inline elimina Pinar antes del handoff o el almacenamiento.",
      sections: [
        {
          heading: "Campos y URLs sensibles",
          paragraphs: [
            "Pinar redacta campos de contraseña, pago, token y OTP; elimina fragmentos de URL; y quita claves de consulta sensibles conocidas como access_token, api_key, auth, password, secret, token y jwt. Puedes añadir más nombres de clave de consulta en los ajustes de la extensión.",
          ],
        },
        {
          heading: "Handoff estructurado",
          paragraphs: [
            "El analizador de visual-context acepta las versiones de esquema compatibles y redacta errores internos de análisis en lugar de exponer secretos en bruto. Los datos de screenshot inline se eliminan de los handoffs de texto; el paquete usa una ruta acotada o una referencia URL en su lugar.",
          ],
        },
        {
          heading:
            "Observar el informe de redacción y las imágenes inline descartadas",
          paragraphs: [
            "Pinar redacta campos de contraseña, pago, token y código de un solo uso, y luego limpia la URL de la página. Los valores de consulta que parecen secretos conocidos se sustituyen por [redacted]. Se incluyen los nombres extra que añades en ajustes. Las subcadenas coincidentes también se eliminan del título, la descripción, la URL y los pins.",
            "El bloque visual-context copiado conserva `captureId` aunque el resto del payload no se pueda analizar. Los bytes de screenshot inline se descartan del paquete de texto para que la copia conserve una ruta de archivo o una URL de visor. Si algunas regiones no se pudieron inspeccionar, el pegado incluye un aviso de privacidad.",
          ],
          bullets: [
            "Tras una copia, lee los avisos de privacidad en el pegado; algunas regiones pueden marcarse como no inspeccionadas.",
            "Añade nombres extra de clave de consulta como tokens separados por coma, espacio o punto y coma; la coincidencia no distingue mayúsculas.",
            "Si el JSON de handoff pegado aún contiene una URL de screenshot data:, vuelve a capturar para que el paquete de texto conserve una ruta o una URL de visor.",
          ],
        },
      ],
    },
    "local-security-and-recovery": {
      title: "Seguridad local y recuperación",
      summary:
        "Entiende tokens de capacidad, orígenes de confianza, migraciones locales y una recuperación de arranque segura.",
      sections: [
        {
          heading: "Confianza de la API local",
          paragraphs: [
            "La API local acepta loopback y el origen de extensión publicado, y luego verifica un secreto de capacidad almacenado con permisos de archivo restrictivos. La rotación del token mantiene válido el secreto anterior durante 24 horas para que los procesos activos puedan adoptar el valor nuevo; la revocación elimina el archivo y obliga a una nueva autorización.",
          ],
        },
        {
          heading: "Recuperación segura",
          paragraphs: [
            "Un bloqueo PID de bandeja obsoleto se reemplaza mientras una instancia viva permanece intacta. Detener y reiniciar usan primero el camino ordenado del helper; en macOS, un listener atascado se termina solo después de que siga respondiendo más allá de la espera. Un JSON de historial de respaldo corrupto se restablece a un esquema en blanco con Personal e Inbox protegidos. Los screenshots heredados bajo una ruta anidada shots/shots se migran sin sobrescribir conflictos de nombre.",
          ],
        },
        {
          heading:
            "Presentar el secreto de capacidad y recuperar un almacén local roto",
          paragraphs: [
            "El espacio de trabajo local solo acepta la aplicación Pinar y la extensión oficial. La rotación mantiene válido el secreto anterior el tiempo suficiente para que los procesos en ejecución se pongan al día; la revocación obliga a una nueva autorización.",
            "Si ya hay otra instancia de Pinar en ejecución, esa instancia permanece en su sitio. Las carpetas de screenshots anidadas se migran sin sobrescribir conflictos de nombre. Si el historial local no puede abrirse, Pinar recupera un proyecto Personal y una Inbox usables en lugar de cerrarse de golpe.",
          ],
          bullets: [
            "Sigue usando la extensión oficial y la aplicación Pinar; otros sitios no pueden hablar con el espacio de trabajo local.",
            "Después de revocar el acceso local, reinicia Pinar para que el espacio de trabajo pueda autorizarse de nuevo.",
            "Si el historial local no puede abrirse, espera un proyecto Personal y una Inbox recuperados en lugar de un cierre inesperado.",
          ],
        },
      ],
    },
    "telemetry-and-policies": {
      title: "Telemetría, consentimiento y políticas",
      summary:
        "Entiende la telemetría opcional, la aceptación del servicio alojado y la licencia del software para el uso local.",
      sections: [
        {
          heading: "Métricas de ciclo cerrado",
          paragraphs: [
            "Las métricas de ciclo están desactivadas salvo que te unas. Cuando están desactivadas, los envíos se descartan. Cuando están activadas, el sanitizador permite eventos operativos, duración, agente y confianza de reubicación, pero rechaza comentarios, títulos, URLs, caminos DOM, selectores, screenshots, marcado y contenido en bruto.",
          ],
        },
        {
          heading: "Consentimiento y licencia",
          paragraphs: [
            "La persistencia remota y el checkout registran la aceptación de los Términos, la Política de privacidad y la Política de uso aceptable vigentes. La aplicación de escritorio, el helper local y la extensión de navegador en distribuciones que incluyen la Licencia de Uso del Software de Pinar están regidas por esa licencia de software, disponible en /legal/eula; el uso local sigue siendo gratuito, no requiere cuenta de Cloud y el código fuente es público bajo la licencia FSL-1.1-MIT (véase LICENSE), con DJALMAJR LTDA como licenciante; cada versión se convierte a la licencia MIT dos años después de su publicación. Las copias anteriores y el código que abarcan, y los componentes de terceros, conservan los derechos de la licencia que recibieron. La licencia del software no es retroactiva sobre las concesiones anteriores, y Pinar Cloud tiene sus propios Términos. Retención, reembolsos y subprocesadores tienen documentos publicados aparte.",
          ],
        },
        {
          heading:
            "Verificar payloads de adhesión y el conjunto de políticas publicado",
          paragraphs: [
            "Las métricas de ciclo permanecen desactivadas salvo que te unas. Cuando están activadas, solo se envían eventos operativos. Se rechazan comentarios, títulos, URLs, selectores, screenshots y contenido similar.",
            "El checkout y el registro Remote Free registran las versiones de política aceptadas. Términos, Privacidad, Uso aceptable, Retención, Reembolsos, la Licencia de Uso del Software en https://pinar.dev/legal/eula, el aviso histórico de licencia en https://pinar.dev/legal/fair-source y Subprocesadores se publican en https://pinar.dev/legal/. El uso solo local que nunca contacta el servicio alojado no necesita cuenta alojada. Las preguntas van a contact@pinar.dev o contato@pinar.dev.",
          ],
          bullets: [
            "Deja las métricas de ciclo desactivadas salvo que pretendas unirte; un ajuste desactivado no transmite un lote.",
            "Antes de la persistencia alojada o el checkout, abre Términos, Privacidad y Uso aceptable desde https://pinar.dev/legal/terms, /privacy y /acceptable-use.",
            "Lee la licencia de software aplicable, conserva los derechos que recibieron las copias anteriores y los componentes de terceros y consulta https://pinar.dev/legal/subprocessors para la lista actual de proveedores.",
          ],
        },
      ],
    },
  },
} satisfies HelpLocale;

export default locale;
