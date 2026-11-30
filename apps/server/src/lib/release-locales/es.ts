import type { ReleaseLocale } from "../release-content";

const locale = {
  ui: {
    allReleases: "Todas las novedades",
    backToReleases: "Volver a las novedades",
    firstRelease: "Esta es la primera versión",
    historyDescription: "Abre el historial para ver todas las tags publicadas.",
    latestRelease: "Estás en la más reciente",
    metaDescription: "Notas oficiales de cada versión etiquetada de Pinar.",
    next: "Siguiente",
    pageDescription:
      "Cada nota corresponde a una versión publicada o preparada para el próximo lanzamiento, sin mezclar trabajo fuera de ese alcance.",
    pageTitle: "Novedades de Pinar",
    previous: "Anterior",
    releaseNavigation: "Navegación de versiones",
    releaseNotFound: "Versión no encontrada",
    releaseNotFoundDescription:
      "Esta versión no está en el historial publicado.",
    upcomingRelease: "Próxima versión · aún no publicada",
    viewDetails: "Ver detalles",
    whatChanged: "Qué cambió",
  },
  releases: {
    "v0.11.2": {
      changes: {
        "release-integration-checks": {
          description:
            "Las pruebas de la versión se ejecutan una vez en la solicitud de integración, antes de que los cambios lleguen a la rama principal.",
          title: "Comprobaciones antes de integrar la versión",
        },
        "test-directory-cleanup": {
          description:
            "Las pruebas de instalación y de navegador eliminan los directorios temporales que crean y conservan los archivos de diagnóstico cuando falla una prueba.",
          title: "Limpieza tras las pruebas automatizadas",
        },
      },
      summary:
        "Esta actualización mejora las comprobaciones de las versiones y la limpieza de archivos temporales de las pruebas automatizadas.",
      title: "Actualización de mantenimiento",
    },
    "v0.11.1": {
      changes: {
        "desktop-release-windows": {
          description:
            "Actualiza en macOS, Windows o Linux para tener los cambios de la v0.11.0 en el escritorio; esta versión corrige la compilación del instalador de Windows que impidió la publicación del lanzamiento de escritorio de la v0.11.0.",
          title: "Apps de escritorio para macOS, Windows y Linux",
        },
      },
      summary:
        "Las apps para macOS, Windows y Linux ya están publicadas con todo lo anunciado en la v0.11.0; esta versión corrige la compilación del instalador de Windows que impidió la publicación del lanzamiento de escritorio de la v0.11.0.",
      title: "Los cambios de la v0.11.0, ahora en tu escritorio",
    },
    "v0.11.0": {
      changes: {
        "public-source-licensing": {
          description:
            "El código fuente se publica en github.com/zommehq/pinar bajo la Functional Source License, Version 1.1, MIT Future License (FSL-1.1-MIT): es código fuente público, que se convierte en la licencia MIT dos años después de cada versión. Pinar Cloud ahora pide una nueva aceptación de los términos de 2026-11-27. Los scripts de instalación verifican el manifiesto de la versión y el sha256 de cada artefacto antes de instalar o ejecutar nada.",
          title: "El código fuente de Pinar es público",
        },
        "assistant-code-mode": {
          description:
            "Con PINAR_ASSISTANT_CODE_MODE=on, el asistente conduce sus herramientas mediante modo de código, y el MCP local ahora usa ese modo por defecto: el catálogo solo lista pinar.search y pinar.execute, los agentes escriben JavaScript con hasta 50 intentos de escritura por ejecución (las escrituras surten efecto inmediato y no son transaccionales; el resultado cuenta las que tuvieron éxito), cada ejecución tiene un tope de un script de 20.000 caracteres y 128 llamadas al host, y un script que falla devuelve un error con el estado, el código, las escrituras y las llamadas al host, en lugar de un resultado exitoso. Las mismas dos herramientas están disponibles en Pinar Cloud con PINAR_MCP_CODE_MODE=on; PINAR_MCP_CODE_MODE=off restaura el catálogo clásico.",
          title: "Modo de código en el asistente y el MCP",
        },
        "assistant-sequence-cards": {
          description:
            "Las preguntas y confirmaciones ya no se apilan en un solo composer: el asistente pregunta una a una, con contador de paso (Paso n de m), navegación anterior y siguiente, omisión y respuesta de texto libre, para que recorras la lista de una en una.",
          title: "Pregunta y confirma paso a paso",
        },
        "assistant-history-polish": {
          description:
            "Los turnos reproducidos conservan el texto de la pregunta, el historial registra si el texto de una tarjeta lo escribió el modelo o es texto de respaldo, en lugar de descartarlo, un preámbulo con GFM ya no duplica la pregunta, y una respuesta que afirma una propuesta que el turno no creó se marca debajo de la respuesta. El prompt ahora pide las opciones como una tarjeta (no como opciones en texto), conserva una respuesta que pregunta y una confirmación siguiente en el historial, y responde sin herramientas en el último paso del turno; sus mensajes se alinean con el cuadro de indicaciones, la papelera tiene su propia superficie de hover y la cadena de respaldo de OpenAI gana un modelo más.",
          title: "Un asistente más fiel",
        },
        "ai-settings-model-list": {
          description:
            "Los ajustes de IA ofrecen como lista los modelos que realmente expone tu endpoint, con texto libre como alternativa. Los modelos se filtran por tipo (un modelo de lenguaje para el asistente, un modelo de transcripción para la voz), los tipos desconocidos ya no ocultan un modelo de los campos, y guardar “Desactivada” confirma que la IA está desactivada sin pedir clave. Cuando guardas sin probar, la confirmación ya no afirma una conexión probada. Las llamadas locales al endpoint OpenCode Go ahora envían la cabecera de sesión, así que chat, transcripción, listado de modelos, pruebas de conexión y las descripciones de las imágenes de los pins funcionan ahí.",
          title: "Una lista de modelos que se ajusta a tu endpoint",
        },
        "voice-recording-bar": {
          description:
            "El editor de comentarios de pin ahora muestra la barra de grabación con la forma de onda y el tiempo transcurrido sobre el límite (“Ns / 120s”), como la extensión, y el medidor se desactiva limpiamente cuando termina la grabación.",
          title: "Una barra de voz que coincide con la extensión",
        },
        "cloud-shot-privacy": {
          description:
            "Una captura ya solo se sirve a la sesión que la creó: la caché en los enlaces es privada, el servidor monta la URL de la captura, y Pinar Cloud ya no confía en el shot ID ni en el byte size proporcionados por el cliente. Los 404 de imágenes y las lecturas autenticadas con token ya no se almacenan en caché, y el ID de cada sesión se reserva de forma atómica antes de tocar su imagen.",
          title: "Las capturas de la nube permanecen privadas para sus sesiones",
        },
        "local-collections-api": {
          description:
            "El servidor local ahora responde a GET /api/collections/:id, para que los scripts y las herramientas obtengan una colección en lugar de solo listarla o crearla a ciegas. La CLI y la app de la bandeja también fijan el bind del servidor local a 127.0.0.1 incluso cuando el entorno exporta HOST o NITRO_HOST, para que siga siendo accesible solo desde su propia máquina. En una instalación EdgeR autoalojada, el instalador ahora lleva al allowNet de egreso del manifiesto desplegado los hosts detrás de AI_BASE_URL y S3_ENDPOINT (solo https, sin duplicar).",
          title: "Lee colecciones en local, con los hosts del servidor más estrechos",
        },
      },
      summary:
        "El asistente ahora pregunta y confirma paso a paso, permanece fiel en el historial y responde incluso en el límite de pasos. El MCP local ejecuta el modo de código por defecto, y Pinar Cloud lo ofrece con PINAR_MCP_CODE_MODE=on; los ajustes de IA ofrecen una lista de modelos filtrada, la barra de voz coincide con la extensión, las capturas de la nube permanecen privadas para sus sesiones y el código fuente de Pinar es público bajo FSL-1.1-MIT — con una nueva aceptación requerida en Pinar Cloud.",
      title:
        "Un asistente que pregunta paso a paso, modo de código MCP y el código fuente público de Pinar",
    },
    "v0.10.1": {
      changes: {
        "assistant-history-view": {
          description:
            "El historial de conversas ocupa el panel del asistente, con Atrás, un destaque para la conversación actual y estados de carga, vacío y de reintento.",
          title: "Abre el historial en su propia vista",
        },
        "assistant-history-preservation": {
          description:
            "Tu borrador, tu posición de lectura y la respuesta en curso permanecen intactos mientras el historial está abierto. La tecla Esc cierra la confirmación de eliminación por separado del historial, incluso en pantallas estrechas.",
          title: "Vuelve sin perder tu sitio",
        },
      },
      summary: "Navega por las conversas sin apretar la respuesta actual.",
      title: "El historial de conversas en su propia vista",
    },
    "v0.10.0": {
      changes: {
        "assistant-batches": {
          description:
            "El asistente agrupa los movimientos de sesiones y las eliminaciones de colecciones en una única propuesta. Abre la lista completa, filtrola y elimina elementos antes de confirmar. Actualizar la selección crea una nueva propuesta sin ejecutarla. Eliminar colecciones mantiene sus sesiones y pins en la Bandeja de entrada.",
          title: "Revisa un lote y confírmalo una sola vez",
        },
        "assistant-batch-results": {
          description:
            "Cada lote muestra el progreso y el resultado de sus elementos. Cuando algunos fallan, puedes preparar una nueva propuesta para los elementos con fallo comprobado o no intentados, sin repetir los que tuvieron éxito. El deshacer disponible se mantiene para los movimientos completados. Si un resultado es incierto, compruébalo antes de volver a intentarlo; no se ofrece el reintento automático.",
          title: "Sigue el progreso y revisa resultados parciales",
        },
        "assistant-response-order": {
          description:
            "Las tarjetas de propuesta aparecen antes de la explicación completa, incluso mientras el asistente sigue escribiendo. Puedes confirmar una propuesta lista mientras continúa el texto. Detener la respuesta conserva la propuesta ya preparada y tu posición de desplazamiento elegida se mantiene.",
          title: "Lee la explicación después de las tarjetas de propuesta",
        },
        "capture-export-order": {
          description:
            "El contexto de sesión copiado lista sus capturas en orden de creación, con el texto de la página correspondiente, los pins y las referencias del visor juntos. Los identificadores de captura y de pin se conservan.",
          title: "Copia capturas en orden de creación",
        },
      },
      summary:
        "Revisa y confirma lotes una sola vez, sigue cada resultado y lee las explicaciones después de las tarjetas de propuesta. Las capturas copiadas conservan su orden de creación.",
      title: "Una confirmación por cada lote",
    },
    "v0.9.8": {
      changes: {
        "macos-install-launcher": {
          description:
            "La app distribuida de macOS ahora incluye el lanzador normal, así que, tras salir de Pinar, la siguiente apertura funciona como siempre. El instalador, ejecutado desde un checkout, te pide que salgas de Pinar antes de reemplazarla si está en ejecución y, tras abrirla, comprueba que la versión esperada arrancó realmente; si no, muestra lo que encontró en lugar de parecer un éxito.",
          title: "La app de macOS se reabre normalmente y el instalador comprueba la versión nueva",
        },
        "agent-session-start": {
          description:
            "En el repositorio de Pinar, iniciar una nueva sesión de agentes ya no muestra un error de un hook de proyecto que apuntaba a un script que ya no existe. Pinar sigue iniciando el servidor local como antes.",
          title: "Las sesiones de agentes en el repositorio de Pinar empiezan sin el error del hook antiguo",
        },
      },
      summary:
        "La app distribuida de macOS ahora incluye el lanzador normal, así que salir de Pinar y volver a abrirlo funcionan como siempre. El instalador, ejecutado desde un checkout, te pide que salgas de Pinar antes y comprueba que la versión nueva arrancó realmente. En el repositorio de Pinar, las nuevas sesiones de agentes empiezan sin el error del hook antiguo.",
      title: "La app de macOS se reabre normalmente, el instalador comprueba la versión nueva y sesiones de agentes sin el error antiguo",
    },
    "v0.9.7": {
      changes: {
        "collection-access": {
          description:
            "Los enlaces compartidos y los colaboradores usan un solo diálogo, con esqueletos mientras carga, estados vacíos claros y tarjetas responsivas. Los enlaces publicados mantienen juntas las acciones de copiar y revocar.",
          title: "Gestiona el acceso a la colección en un solo diálogo",
        },
        "assistant-state": {
          description:
            "El botón del encabezado sigue destacado mientras el panel del asistente está abierto, incluso después de que el puntero se aleje.",
          title: "Ve cuándo está abierto el asistente",
        },
        "pricing-clarity": {
          description:
            "La insignia del precio regional está junto a la oferta Pro, y los detalles de la prueba y la comparación de planes son más fáciles de leer. Los precios y las reglas de la prueba no cambian.",
          title: "Encuentra los precios regionales y los detalles de la prueba",
        },
        "agent-connections": {
          description:
            "Las sesiones MCP heredadas siguen funcionando cuando las solicitudes llegan a otro proceso del servidor. Los límites de conexión se reparten de forma equitativa entre las cuentas.",
          title: "Mantén las conexiones de agentes funcionando entre procesos",
        },
        "desktop-updates": {
          description:
            "La publicación de actualizaciones rechaza un manifiesto de macOS o de Windows cuya versión difiere de la etiqueta de release antes de enviar cualquier archivo. Las compilaciones locales de prelanzamiento se comprueban contra su propia versión del producto.",
          title: "Comprueba las versiones de las actualizaciones antes de publicarlas",
        },
        "legal-links": {
          description: "La dirección /legal ahora te lleva directamente a los términos de uso.",
          title: "Abre los términos desde la dirección legal",
        },
      },
      summary:
        "Compartir colecciones y gestionar colaboradores muestra estados de carga y de vacío más claros. El botón del asistente permanece destacado mientras su panel está abierto, los detalles de precios son más fáciles de encontrar, las conexiones de agentes son más fiables y los metadatos de las actualizaciones de escritorio se comprueban antes de publicarse.",
      title: "Acceso más claro a las colecciones y actualizaciones de escritorio más seguras",
    },
    "v0.9.6": {
      changes: {
        "assistant-stop": {
          description:
            "Al detener al asistente, la respuesta también se detiene en el servidor, sin seguir ejecutándose ni bloquear la conversación. La respuesta parcial se conserva y se marca como detenida. Si vuelves a abrir una conversación mientras se genera una respuesta, verás que el asistente sigue respondiendo.",
          title: "Detener también para la respuesta en el servidor",
        },
        "assistant-preferences": {
          description:
            "El asistente web de Pinar Cloud puede proponer cambios en tus preferencias. La propuesta muestra cada preferencia modificada, con el valor anterior y el nuevo, para que la confirmes, y puedes deshacer el cambio. Esta función no está disponible en el asistente local.",
          title: "Confirma y deshaz cambios de preferencias en Pinar Cloud",
        },
        "api-key-scope-picker": {
          description:
            "En Configuración → Claves de API, al crear una clave puedes elegir Lectura, Gestionar contenido, Completo o Personalizado. Personalizado permite elegir Lectura y Escritura por recurso. La lista muestra el perfil o el número de ámbitos de cada clave y qué clave la creó, y el Historial muestra las creaciones y revocaciones.",
          title: "Elige los ámbitos de las claves de API en Configuración",
        },
        "cloud-mcp-account-tools": {
          description:
            "Con los ámbitos correspondientes, las claves de API pueden crear, listar y revocar claves secundarias mediante MCP de Pinar Cloud, listar, invitar y revocar colaboradores de colecciones, listar elementos compartidos y leer y actualizar preferencias de entrega. Una clave secundaria no puede tener más acceso ni caducar después de la clave que la creó; revocar una clave también revoca sus claves secundarias, y las acciones quedan en el historial de auditoría. Las invitaciones se limitan a 20 por hora y por cuenta, y solo la persona invitada puede aceptar. El asistente web puede leer elementos compartidos, preferencias y colaboradores, pero no gestionar claves ni invitar colaboradores.",
          title: "Más herramientas de cuenta mediante MCP de Pinar Cloud",
        },
        "sign-in-errors": {
          description:
            "Los errores de acceso aparecen ahora en tu idioma en el sitio, en el formulario que funciona sin JavaScript y en la extensión. Un código incorrecto recibe la misma respuesta independientemente de su estado. Si la extensión no se instaló desde una fuente oficial, explica cómo reinstalarla desde Chrome Web Store.",
          title: "Errores de acceso en tu idioma",
        },
        "security-hardening": {
          description:
            "Los enlaces públicos solo muestran registros de la persona que los compartió. Tu clave guardada del proveedor de IA solo se envía a la dirección para la que se guardó. La extensión sigue usando el Pinar local que demostró su identidad, en lugar de otro proceso en un puerto cercano, y apaga el micrófono al eliminar la clave del proveedor. Los archivos de voz demasiado grandes se rechazan antes de leerlos.",
          title: "Más seguridad al compartir, guardar claves y usar voz",
        },
        "desktop-downloads": {
          description:
            "Si usas v0.9.5 o anterior, esta actualización no llegará automáticamente: reinstala una vez con el script de instalación o el instalador de pinar.dev; después, las actualizaciones volverán a ser automáticas. Las descargas y actualizaciones automáticas de la app de escritorio vienen ahora de releases.pinar.dev. La app de Windows usa el nuevo entorno Bun y reconoce su propia instancia en ejecución con más fiabilidad.",
          title: "Las actualizaciones de escritorio requieren reinstalar una vez",
        },
      },
      summary:
        "Detener ahora para al asistente en el servidor, Pinar Cloud permite cambiar preferencias con confirmación y deshacer, y Configuración incorpora ámbitos e historial de claves de API. MCP Cloud ofrece más herramientas de cuenta, los errores de acceso aparecen en tu idioma, mejora la seguridad y las descargas de escritorio pasan a releases.pinar.dev. Si usas v0.9.5 o anterior, esta actualización no llegará automáticamente: reinstala una vez con el script de instalación o el instalador de pinar.dev; después, las actualizaciones volverán a ser automáticas.",
      title: "Detener que realmente detiene, ámbitos de claves en Configuración y más herramientas MCP Cloud",
    },
    "v0.9.5": {
      changes: {
        "sign-in-without-js": {
          description:
            "Entrar con el código por correo funciona aunque la página no termine de cargar, por ejemplo en un navegador antiguo, con una conexión lenta o con JavaScript bloqueado. Los formularios se envían directamente y la pantalla vuelve con el siguiente paso o con el mensaje de error. Tu correo no aparece en la dirección de la página.",
          title: "Entra por correo aunque la página no termine de cargar",
        },
        "api-keys": {
          description:
            "En Configuración, “Acceso de agentes” ahora se llama “Claves de API”: la misma clave sirve para agentes mediante MCP y para integraciones por API. Al crear una clave, puedes elegir “Sin caducidad” o cualquier fecha en el selector de fecha, en lugar del límite anterior de 90 días.",
          title: "Claves de API con caducidad a tu elección",
        },
        "api-key-scopes": {
          description:
            "Los permisos Lectura, Gestionar, Compartir y Completo de las claves de API ahora funcionan como ámbitos sobre proyectos, colecciones, lotes, sesiones, pins, comentarios y elementos compartidos. Las claves existentes mantienen exactamente el acceso que tenían. En el MCP de Pinar Cloud, cada clave solo ve las herramientas que permiten sus permisos; también puedes limitar esa lista con ?toolsets= en la dirección del MCP. Los errores incluyen un código estable que tus integraciones pueden reconocer. Las claves nuevas empiezan por pinar_ak_; las antiguas, por pak_, siguen siendo válidas.",
          title: "Las claves de API ahora funcionan mediante ámbitos de permisos",
        },
        "voice-web": {
          description:
            "En la app web, puedes grabar un comentario de voz en un pin y en el asistente. Al detener la grabación, el texto transcrito se inserta en el campo para que lo revises, sin enviarse automáticamente.",
          title: "Graba comentarios de voz en la app web",
        },
        "assistant-panel": {
          description:
            "El panel del asistente se ha rediseñado: la conversación sigue la respuesta mientras llega, las sugerencias se convierten en botones y las propuestas de cambio muestran la confirmación con más claridad. Cada respuesta final tiene la acción Copiar.",
          title: "Una conversación con el asistente más fácil de seguir",
        },
        "extension-voice": {
          description:
            "En la extensión, con la limpieza de la transcripción activada, el texto limpio se aplica directamente al comentario, sin un paso de sugerencia. La opción está en la pestaña Captura y, durante la grabación, el botón de enviar se sustituye por el de detener.",
          title: "La transcripción limpia va directa al comentario de la extensión",
        },
        "windows-tray": {
          description:
            "En Windows, la app de la bandeja sustituye un servidor local de otra versión que ya esté en ejecución, en lugar de quedarse vinculada a él.",
          title: "La app de Windows sustituye un servidor local de otra versión",
        },
      },
      summary:
        "Las claves de API mantienen sus permisos existentes, ahora implementados como ámbitos, y ofrecen una caducidad a tu elección. La app web recibe comentarios de voz y un panel del asistente rediseñado. Entrar por correo funciona aunque la página no termine de cargar, la voz en la extensión es más directa y la app de Windows sustituye un servidor local de otra versión.",
      title: "Claves de API, comentarios de voz en la app web y acceso más fiable",
    },
    "v0.9.4": {
      changes: {
        "cloud-own-endpoint-removed": {
          description:
            "Pinar Cloud ya no ofrece tu propio endpoint de IA en Configuración → Asistente de IA. El asistente, la transcripción de voz, los pasos escritos de reproducción, la búsqueda en los pins y la elección automática de la colección usan siempre la IA de Pinar, con créditos, y “Usar créditos de Pinar” ya no aparece. Los endpoints y las claves de API guardados en Pinar Cloud se eliminan con esta versión. La app local sigue usando el endpoint de IA que configuras en ella.",
          title: "Tu propio endpoint de IA sale de Pinar Cloud",
        },
        "ai-legal-shorter": {
          description:
            "La Política de Privacidad, los Términos del Servicio y la página Proveedores de Servicio y Subencargados ya no describen tu propio endpoint, y su sección de IA es más corta: para los datos de terceros en lo que capturas, tú eres el responsable del tratamiento y respondes por su base legal, también cuando usas las funciones de IA de Pinar Cloud, y Pinar trata ese contenido como encargado. Si usas Pinar Cloud, vuelves a aceptar los documentos actualizados.",
          title: "Sección de IA más corta en los documentos legales",
        },
        "mobile-viewer-settings": {
          description:
            "En el móvil, el enlace de la página en el visor de capturas se corta con puntos suspensivos dentro de su espacio y vuelve a abrir la página, en lugar de quedar debajo de los botones del visor. En Configuración, cada fila muestra su título y su descripción encima del campo, que ocupa todo el ancho, y el aviso de guardado ya no tapa el botón Guardar. En pantallas más grandes, nada cambia.",
          title: "Enlace de la página y filas de Configuración corregidos en el móvil",
        },
      },
      summary:
        "Pinar Cloud deja de ofrecer tu propio endpoint de IA, y las claves guardadas se eliminan. Los documentos legales tienen una sección de IA más corta, con nueva aceptación para Pinar Cloud. En el móvil, el enlace de la página en el visor de capturas y las filas de Configuración vuelven a funcionar.",
      title: "La IA de Pinar Cloud solo con créditos y términos de IA más cortos",
    },
    "v0.9.3": {
      changes: {
        "collection-create-waits": {
          description:
            "En el espacio de trabajo, abrir “Nueva colección” antes de que carguen tus proyectos ya no cierra el diálogo sin crear nada ni pierde el nombre que escribiste: “Crear” queda desactivado hasta que el proyecto carga, y el nombre sigue en el campo.",
          title: "Nueva colección espera a que carguen tus proyectos",
        },
        "byok-own-address-ignored": {
          description:
            "Un endpoint propio guardado con la dirección del propio Pinar (pinar.dev) ya no lo usan el asistente ni las demás funciones de IA: esas solicitudes pasan por la IA de Pinar y usan créditos. Para usar un endpoint tuyo, guarda su URL en Configuración → Asistente de IA.",
          title: "Un endpoint propio con la dirección de Pinar deja de usarse",
        },
      },
      summary:
        "“Crear” en el diálogo de nueva colección espera a que carguen tus proyectos y conserva el nombre que escribiste. Un endpoint propio guardado con la dirección de Pinar deja de usarse, y esas solicitudes pasan por la IA de Pinar con créditos.",
      title: "Nueva colección espera a que carguen tus proyectos",
    },
    "v0.9.2": {
      changes: {
        "assistant-panel-steps": {
          description:
            "Mientras el asistente trabaja, el panel muestra lo que está haciendo, con cada consulta como un paso: un paso hecho lleva una marca, y uno que falló aparece como “no completado”. Cuando llega la respuesta, los pasos se pliegan en una línea, como “3 pasos”, que puedes abrir. Después de 20 segundos sin progreso, el panel avisa que está tardando más de lo normal. Detener una respuesta conserva lo que ya se escribió y la marca como “Respuesta interrumpida”, con “Intentar de nuevo”. Los bloques de código de las respuestas tienen un botón para copiar, una respuesta que falla muestra “Intentar de nuevo” como un icono junto al mensaje, y la falta de créditos aparece en una tarjeta propia con el enlace para comprar más.",
          title: "El asistente muestra cada paso y conserva las respuestas interrumpidas",
        },
        "sidebar-count-cap": {
          description:
            "En la barra lateral del espacio de trabajo, un número de sesiones por encima de 999 ahora se muestra como “999+”, así que ya no tapa el nombre ni el botón de acciones, en el móvil y en pantallas más grandes. Los lectores de pantalla siguen anunciando el número completo.",
          title: "Los números por encima de 999 se muestran como 999+ en la barra lateral",
        },
      },
      summary:
        "El panel del asistente muestra cada consulta como un paso, pliega los pasos cuando llega la respuesta, avisa cuando tarda más de lo normal y conserva la respuesta interrumpida con la opción de intentarlo de nuevo. En la barra lateral, los números por encima de 999 se muestran como “999+”.",
      title: "El asistente muestra cada paso y conserva las respuestas interrumpidas",
    },
    "v0.9.1": {
      changes: {
        "byok-test-before-save": {
          description:
            "En Configuración → Asistente de IA, “Probar y guardar” prueba la URL, la clave y los modelos que escribiste antes de guardar tu endpoint en Pinar Cloud, y solo guarda cuando al menos una capacidad pasa; si ninguna pasa, no se guarda nada y la configuración anterior sigue vigente. “Probar conexión” vuelve a probar el endpoint guardado, y solo el botón que pulsaste muestra el progreso.",
          title: "Tu propio endpoint se prueba antes de guardarse",
        },
        "assistant-slow-models": {
          description:
            "El asistente ya no termina una respuesta después de 60 segundos fijos: espera mientras el modelo sigue respondiendo y se detiene después de 1 minuto sin ninguna respuesta, 3 minutos en el mismo intento o 4 minutos en total y ofrece “Intentar de nuevo”. Después de un error, “Consultando…” ya no queda en la conversación. El botón del asistente en el encabezado ahora es solo el icono, sin fondo.",
          title: "El asistente espera a un modelo lento que sigue respondiendo",
        },
      },
      summary:
        "Tu propio endpoint de Pinar Cloud se prueba antes de guardarse, y solo el botón que pulsaste muestra el progreso. El asistente espera a un modelo lento mientras sigue respondiendo, deja de mostrar “Consultando…” después de un error y el botón del asistente en el encabezado ahora es solo el icono.",
      title: "Endpoint propio probado antes de guardar y un asistente que espera a los modelos lentos",
    },
    "v0.9.0": {
      title: "Tu propio endpoint de IA en Pinar Cloud",
      summary:
        "Las cuentas Pro en Pinar Cloud pueden registrar su propio endpoint de IA, los errores de IA del asistente, la reproducción y la voz ahora muestran la causa con una opción, los documentos legales describen ese endpoint, con nueva aceptación para Pinar Cloud, y el número de la barra lateral ya no tapa el botón de acciones en el móvil.",
      changes: {
        "own-ai-endpoint": {
          title: "Tu propio endpoint en Pinar Cloud (Pro)",
          description:
            "En Pinar Cloud, las cuentas Pro pueden registrar su propio endpoint en Configuración → Asistente de IA: URL base HTTPS, clave API y modelos opcionales de chat, Embeddings y transcripción. Una función es atendida por ese endpoint, sin créditos de Pinar Cloud, cuando su capacidad pasa la prueba de conexión; una función cuya capacidad no pasó sigue usando los proveedores de Pinar, con créditos, con la excepción de la búsqueda en los pins de una respuesta atendida por ese endpoint, que usa la visión y los Embeddings del endpoint cuando pasan, o solo el texto cuando no pasan. Cuando el endpoint falla, el asistente y los pasos escritos de reproducción muestran la causa con “Intentar de nuevo” y “Usar créditos de Pinar”, y la extensión ofrece reenviar la misma grabación de voz con créditos.",
        },
        "own-endpoint-legal-update": {
          title: "Documentos legales actualizados para tu propio endpoint",
          description:
            "La Política de privacidad, los Términos del Servicio y la página Service Providers and Subprocessors ahora describen tu propio endpoint de IA: tú eliges y contratas al proveedor, su tratamiento sigue los términos entre tú y él, y Pinar solo le reenvía tus solicitudes. El tratamiento ocurre donde ese proveedor trata los datos, lo que puede ser fuera de Brasil. El proveedor de ese endpoint no es un subencargado de Pinar. Si usas Pinar Cloud, aceptas de nuevo los documentos actualizados.",
        },
        "sidebar-count-on-phones": {
          title: "El número de la barra lateral ya no tapa el botón de acciones en el móvil",
          description:
            "En el móvil, el botón de acciones (⋮) de las filas de la Bandeja de entrada y de las colecciones en la barra lateral del espacio de trabajo siempre está visible, y el número de sesiones quedaba encima de él. Ahora el número queda al lado del botón, y un nombre largo se corta antes. En pantallas más grandes no cambia nada.",
        },
      },
    },
    "v0.8.1": {
      title: "La voz y los pasos escritos vuelven a funcionar en Pinar Cloud",
      summary:
        "Pinar Cloud vuelve a transcribir los comentarios de voz y a generar pasos escritos de reproducción.",
      changes: {
        "cloud-voice-restored": {
          title: "Vuelven la transcripción de voz y Generar pasos escritos",
          description:
            "En la versión 0.8.0, Pinar Cloud no ofrecía la transcripción de voz ni Generar pasos escritos por un fallo del servidor. Ambas vuelven a funcionar con los mismos créditos de Pinar Cloud: la voz usa 1 crédito hasta 60 segundos y 2 de 61 a 120 segundos, y cada generación de pasos escritos usa 1. La app local no cambia.",
        },
      },
    },
    "v0.8.0": {
      title: "Un asistente para tus capturas",
      summary:
        "Un chat en el espacio de trabajo responde sobre tu trabajo y lo organiza cuando confirmas, una opción de captura elige la colección por ti, todas las funciones de IA de Pinar Cloud usan créditos y la Política de privacidad, los Términos del Servicio y la página Service Providers and Subprocessors se actualizaron, con aceptación renovada para Pinar Cloud.",
      changes: {
        "assistant": {
          title: "Pregunta al asistente sobre tus capturas",
          description: "Un nuevo chat en el espacio de trabajo, en la aplicación local y en Pinar Cloud, responde preguntas sobre tus proyectos, colecciones, sesiones, lotes y pins, incluido lo que aparece en la captura de pantalla de un pin. También crea, renombra, mueve, elimina, comenta, concluye y reabre elementos, siempre como propuesta: nada cambia hasta que confirmas, y algunas acciones se pueden deshacer desde la misma tarjeta. En la aplicación local usa la IA que configuraste en Configuración.",
        },
        "automatic-capture-destination": {
          title: "Pinar elige la colección de las capturas nuevas",
          description: "Activa “Elegir la colección automáticamente” en Configuración → Captura y Pinar coloca cada captura nueva en una de tus colecciones. Si tiene dudas, la captura va a la Bandeja de entrada, y las capturas de un mismo lote se quedan juntas. Las sesiones archivadas así muestran una marca; mover la sesión corrige la elección y quita la marca. La opción necesita la IA disponible. Mientras la opción siga activada sin la IA disponible, las capturas nuevas van a la Bandeja de entrada; para elegir el destino a mano, desactívala.",
        },
        "assistant-credits": {
          title: "Todas las funciones de IA de Pinar Cloud usan créditos",
          description: "En Pinar Cloud, cada llamada de IA ahora ocurre dentro de una acción cobrada. El asistente forma parte de Pro y usa 3 créditos por mensaje, y una respuesta que falla los devuelve; confirmar o deshacer una propuesta no cuesta nada. Generar los pasos escritos de reproducción ahora usa 1 crédito por generación; una generación que falla lo devuelve, y sin saldo la petición se rechaza. Con la elección automática de la colección, cada captura cuya colección elige la IA usa 1 crédito, incluso cuando la respuesta es la Bandeja de entrada; una elección fallida o con el plazo vencido lo devuelve, y sin saldo la IA no interviene y la captura va a la Bandeja de entrada. Subir de nuevo la misma captura no vuelve a cobrar. La indexación ya no ocurre en segundo plano: los pins se indexan solo mientras el asistente responde un mensaje, lo que sus 3 créditos ya cubren, y la elección automática usa el índice que ya existe.",
        },
        "legal-update": {
          title: "Documentos legales actualizados",
          description:
            "La Política de privacidad, los Términos del Servicio y la página Service Providers and Subprocessors se actualizaron. Ahora describen las funciones de IA de Pinar Cloud, que acceden a los proveedores de IA a través del Vercel AI Gateway, que tú sigues siendo el responsable del tratamiento de los datos de terceros en tu contenido mientras Pinar actúa como encargado del tratamiento, que el servicio hospedado se ejecuta en servidores en Alemania y las cookies que usa el servicio: Pinar no usa cookies de publicidad ni de análisis. Si usas Pinar Cloud, aceptas de nuevo los documentos actualizados.",
        },
      },
    },
    "v0.7.4": {
      title: "Pinar Cloud muestra el botón correcto desde el principio",
      summary:
        "Cuando has iniciado sesión en Pinar Cloud, el encabezado del sitio ya no muestra Entrar antes de cambiar a Abrir app, y la tarjeta Apoya el desarrollo Fair Source ya no parpadea en las cuentas Pro.",
      changes: {
        "signed-in-header": {
          title: "Sin Entrar parpadeando cuando ya has iniciado sesión",
          description:
            "Pinar Cloud ahora reconoce tu sesión mientras prepara la página, así que el encabezado muestra Abrir app desde el primer momento y la tarjeta Apoya el desarrollo Fair Source permanece oculta en las cuentas Pro, en lugar de aparecer y luego desaparecer. Si tu sesión no se puede comprobar por un momento, el encabezado espera en lugar de ofrecer Entrar y vuelve a comprobarla poco después.",
        },
      },
    },
    "v0.7.3": {
      title: "Actualizaciones que se instalan desde el menú y una voz más clara con tu propia IA",
      summary:
        "Elegir una actualización en el menú de Pinar ahora la instala y vuelve a abrir Pinar. La aplicación local comprueba tu modelo de transcripción y explica por qué falla la voz, y el centro de ayuda cubre mucho más de Pinar.",
      changes: {
        "desktop-updates": {
          title: "Las actualizaciones se instalan desde el menú de Pinar",
          description:
            "Elegir el elemento de actualización en el menú de Pinar ahora instala la versión descargada y vuelve a abrir Pinar, con el servidor local reiniciado en ella. Las versiones anteriores se cerraban sin actualizar, así que instala esta versión una vez desde la página de descarga; a partir de entonces, las actualizaciones pasan por el menú. Si una actualización no puede empezar, Pinar sigue abierto y el menú lo indica.",
        },
        "local-voice-checks": {
          title: "La voz con tu propia IA explica qué falla",
          description:
            "En la aplicación local, Probar conexión y Guardar en Configuración → Asistente de IA ahora comprueban el modelo de transcripción además del modelo principal y explican por qué falla la transcripción, por ejemplo una clave de API sin permiso para transcribir audio. La configuración se sigue guardando cuando solo falla la transcripción, y un comentario de voz que falla en modo local ya no te pide conectar la extensión a Pinar Cloud.",
        },
        "help-center": {
          title: "Un centro de ayuda más completo",
          description:
            "El centro de ayuda ahora cubre las actualizaciones de la aplicación de escritorio, los hooks de sesión de los agentes, la conexión de agentes a la aplicación local mediante MCP, las claves de API para agentes, tu propia IA en la aplicación local, la colaboración en colecciones, el traslado de datos entre la aplicación local y Pinar Cloud y los mensajes que aparecen cuando una sesión no puede terminar. Se corrigieron varias afirmaciones que ya no coincidían con Pinar.",
        },
      },
    },
    "v0.7.2": {
      title: "Pinar Cloud en un nuevo alojamiento",
      summary:
        "El servicio en la nube de Pinar ahora funciona en un nuevo alojamiento. Las cuentas, capturas, compras y créditos siguen igual, y no tienes que hacer nada.",
      changes: {
        "cloud-hosting": {
          title: "Nuevo alojamiento para el servicio en la nube",
          description:
            "Las capturas compartidas, la transcripción de voz, las sugerencias de IA, los correos de inicio de sesión y los pagos ahora funcionan en un nuevo alojamiento. Durante el traslado, las acciones que guardan datos pueden no estar disponibles durante unos minutos.",
        },
      },
    },
    "v0.7.1": {
      title: "Una bandeja de Pinar más estable en Windows",
      summary:
        "La bandeja de Windows vuelve a abrirse después de cerrarla a la fuerza, sale más rápido, trabaja menos en segundo plano y se reemplaza antes de que el crecimiento de memoria de su runtime ralentice el equipo.",
      changes: {
        "tray-reliability": {
          title: "La bandeja siempre se abre y sale más rápido",
          description:
            "Después de cerrarla desde el Administrador de tareas, Pinar podía negarse a abrir de nuevo hasta borrar a mano un archivo de bloqueo; ahora reconoce que la bandeja anterior ya no existe. Salir desde el menú ya no espera a los temporizadores en segundo plano, y la bandeja dejó de reconstruir el menú y de releer la opción de iniciar con Windows cada dos segundos.",
        },
        "tray-memory-guard": {
          title: "Protección contra el crecimiento de memoria de la bandeja",
          description:
            "El runtime de escritorio bajo la bandeja sigue reservando memoria incluso en reposo. Hasta que se corrija en el origen, la bandeja revisa su propia memoria cada cinco minutos y, por encima de 2 GB, se reemplaza discretamente por una bandeja nueva. El servidor local sigue funcionando, así que las capturas y los agentes no se interrumpen.",
        },
      },
    },
    "v0.7.0": {
      title: "IA local con voz, un camino a Pinar Cloud y un destino de captura más claro",
      summary:
        "Pinar Local vuelve a usar IA con tu propio endpoint compatible con OpenAI, ahora con comentarios de voz. Puedes llevar tu trabajo local a Pinar Cloud, elegir dónde caen las capturas en un solo menú y saber por qué no llegó un código de inicio de sesión.",
      changes: {
        "local-ai-voice": {
          title: "IA local y BYOK con comentarios de voz",
          description:
            "Configuración → IA en Pinar Local conecta un servidor local o tu propio proveedor compatible con OpenAI, con la clave guardada en el almacén del sistema. Con un modelo de transcripción, la extensión graba comentarios de voz en modo local y el servidor local los transcribe y, si quieres, convierte la transcripción en un comentario y criterios de aceptación. No se usan créditos de Pinar.",
        },
        "local-to-cloud-import": {
          title: "Lleva tu trabajo local a Pinar Cloud",
          description:
            "Configuración → Datos exporta proyectos, colecciones, lotes, sesiones y capturas de pantalla de Pinar Local en un solo archivo. En Pinar Cloud, la misma sección lo importa sesión por sesión, con progreso y un botón para cancelar. Importar de nuevo el mismo archivo actualiza lo ya importado en lugar de duplicarlo.",
        },
        "capture-destination-picker": {
          title: "Elige el destino de las capturas en un solo menú",
          description:
            "La app y las opciones de la extensión eligen dónde caen las nuevas capturas con un único menú en cascada: primero el proyecto, luego la colección, con búsqueda, iconos y la ruta elegida visible en el campo. La elección se mantiene sincronizada entre la extensión y el servidor.",
        },
        "sign-in-delivery-errors": {
          title: "Errores claros cuando no se puede enviar un código",
          description:
            "Cuando el correo de inicio de sesión no se puede entregar, Pinar ahora lo indica en tu idioma en lugar de mostrar que se envió un código. La respuesta es la misma tenga o no cuenta la dirección.",
        },
        "windows-desktop": {
          title: "Pinar más estable en Windows",
          description:
            "La app de Windows inicia el servidor local desde la bandeja, respeta el inicio con Windows, instala los hooks de sesión de los agentes y ya no abre una ventana de PowerShell al leer la clave de IA.",
        },
      },
    },
    "v0.6.0": {
      title: "Gestión completa por MCP, entrega enfocada y diálogo de pins más claro",
      summary:
        "Los agentes ahora pueden gestionar proyectos, colecciones, lotes, sesiones, pins y comentarios a través de MCP: en Local sin cuenta y en Cloud con claves con alcance. Por defecto, al finalizar la sesión solo entran en la entrega compacta los pins que aún requieren acción, y el diálogo de pins del viewer deja de ofrecer las pestañas técnicas.",
      changes: {
        "mcp-crud": {
          title: "Gestión completa de sesiones y organización por MCP",
          description:
            "Los agentes pueden crear, leer, actualizar y eliminar proyectos, colecciones, lotes, sesiones, pins y comentarios de pins a través de MCP. Pinar Local ofrece estas operaciones a los agentes en la misma máquina, sin cuenta ni clave; Pinar Cloud aplica el permiso y el alcance de la clave a cada operación.",
        },
        "focused-handoff": {
          title: "Entrega enfocada, con el detalle completo al alcance",
          description:
            "Por defecto, al finalizar la sesión, solo los pins que aún requieren acción entran en la entrega compacta, con el contexto de la página para actuar sobre ellos; el detalle completo de la sesión sigue accesible desde los enlaces de la entrega. Con Prompt se copia el texto, con Link solo el enlace de la sesión y con Off no se copia nada. Las notas de los pins y los comentarios de la conversación siguen siendo editables, según las mismas reglas del viewer en Local y Cloud.",
        },
        "viewer-technical-tabs-removed": {
          title: "Diálogo de pins sin las pestañas técnicas",
          description:
            "El diálogo de pins del viewer ya no ofrece las pestañas técnicas. El contexto del pin ahora se muestra directamente en la vista previa, y la pestaña de conversación se abre primero, reuniendo comentarios, evidencia y ediciones.",
        },
      },
    },
    "v0.5.1": {
      title: "Acceso de agentes a Cloud y revisión de pins más clara",
      summary:
        "Las cuentas Pro pueden proporcionar a los agentes claves de Cloud con alcance y usar operaciones MCP configuradas manualmente. El visor reúne las conversaciones y las acciones de revisión de cada pin, con controles más claros para compartir enlaces.",
      changes: {
        "cloud-agent-access": {
          title: "Claves con alcance para agentes",
          description:
            "Las cuentas Pinar Cloud Pro pueden crear claves personales para agentes con un alcance de recurso, permiso y vencimiento, consultar su estado y último uso, y revocarlas. Las claves con permisos que incluyen lectura pueden acceder a Markdown e imágenes privados dentro de su alcance. Pinar Local no emite estas claves.",
        },
        "agent-mcp-operations": {
          title: "Operaciones de Pinar Cloud mediante MCP",
          description:
            "Un cliente MCP compatible puede usar las operaciones de Cloud después de que configures manualmente su endpoint HTTP y un encabezado Authorization: Bearer con una clave de agente. Las herramientas disponibles leen datos de proyectos, colecciones, sesiones y lotes dentro del alcance; organizan recursos; y publican o revocan enlaces de forma explícita cuando la clave tiene el permiso necesario a nivel de cuenta. No incluye OAuth, descubrimiento automático, eliminación ni operaciones de facturación.",
        },
        "viewer-sharing-followups": {
          title: "Conversaciones de pins y controles para compartir más claros",
          description:
            "El visor reúne la nota original del pin, los comentarios posteriores y los resultados de agentes en la conversación de cada pin. Los usuarios autorizados pueden comentar y concluir o reabrir una revisión. Las miniaturas de capturas se abren en una vista con zoom, con etiquetas de pin más claras y un aviso de privacidad cuando no se revisaron algunas partes. Se pueden publicar, copiar y revocar enlaces; la revocación en bloque afecta solo los enlaces directos de sesiones, no los heredados de un proyecto, colección o lote.",
        },
      },
    },
    "v0.5.0": {
      title: "Revisores en la colección y un espacio más tranquilo",
      summary: "Una cuenta Pro puede invitar revisores a una colección. Cloud alojado sigue la oferta actual de cada cuenta. El visor prepara Copiar prompt al abrir la sesión, y la lista del espacio de trabajo se actualiza con menos carga en segundo plano.",
      changes: {
        "cloud-offer-eligibility": {
          title: "La elegibilidad de Cloud sigue la oferta actual",
          description: "La aplicación local y un servidor autoalojado siguen siendo gratuitos. Pinar Cloud alojado sigue la oferta actual y la elegibilidad de esa cuenta: una cuenta nueva puede recibir una evaluación temporal, y una cuenta anterior puede conservar la elegibilidad que ya tenía. No hay un único plazo para todas las cuentas. Cuando la página de planes ofrece una evaluación, son 14 días de Pinar Cloud, hasta 250 MB, sin tarjeta. La transcripción de voz sigue siendo un beneficio Pro. Durante una evaluación, los complementos de almacenamiento y de créditos de IA requieren Pro.",
        },
        "collection-reviewers": {
          title: "Invita revisores a una colección",
          description: "Una cuenta Pro puede invitar a alguien por correo para ver y revisar una sola colección. El invitado inicia sesión y acepta en la aplicación. El propietario puede revocar el acceso. Si el Pro del propietario termina, la colección sigue en la lista, pero la revisión se pausa hasta que Pro vuelva a estar activo. La invitación no cubre otras colecciones.",
        },
        "viewer-prompt-ready": {
          title: "Copiar prompt queda listo al abrir el visor",
          description: "Abrir una sesión agrupada prepara Copiar prompt en segundo plano. El botón muestra Preparando el prompt… mientras carga y No se pudo preparar el prompt si falla. Copiar prompt sigue siendo la acción principal. Abrir prompt *.md permanece en el menú de la sesión.",
        },
        "quieter-workspace-refresh": {
          title: "La lista del espacio de trabajo se actualiza con menos frecuencia",
          description: "La lista de sesiones busca cambios externos aproximadamente cada 30 segundos, en lugar de cada pocos segundos. Volver a la pestaña, o crear, mover, eliminar o compartir, actualiza lotes y enlaces de uso compartido al momento. Las sesiones que ya están compartidas siguen marcadas entre esas actualizaciones.",
        },
      },
    },
    "v0.4.7": {
      title: "Acceso a Cloud en los ajustes de la extensión",
      summary: "La extensión accede a Pinar Cloud con un código enviado al correo de una cuenta creada en el sitio. Los ajustes se organizan en Preferencias y Captura.",
      changes: {
        "extension-cloud-account-settings": {
          title: "Acceso por correo y ajustes más claros",
          description: "Crea una cuenta en pinar.dev y después solicita un código por correo en los ajustes de Servidor remoto de la extensión. La aceptación legal se realiza en el sitio. Preferencias reúne almacenamiento, idioma y tema; Captura reúne la entrega al agente y la privacidad.",
        },
      },
    },
    "v0.4.6": {
      title: "Acceso por correo y Pro más claros",
      summary: "La verificación por correo tiene un aviso legal más sencillo. Las cuentas con Pro concedido reciben las cuotas normales del plan.",
      changes: {
        "sign-in-and-complimentary-pro": {
          title: "Verificación por correo y ventajas Pro",
          description: "La pantalla de acceso deja de mostrar la versión de los documentos legales y presenta la acción para cambiar de correo con borde. Las cuentas con Pro de cortesía reciben el almacenamiento y los créditos de IA normales del plan.",
        },
      },
    },
    "v0.4.5": {
      title: "Pie de página y menú de cuenta más claros",
      summary: "El pie de la página de inicio sigue al contenido. El menú de cuenta muestra acciones de planes y facturación solo cuando están disponibles.",
      changes: {
        "landing-footer-and-account-menu": {
          title: "Menos espacio vacío en la página de inicio",
          description: "La tarjeta de apoyo y el pie aparecen justo después del contenido. Las cuentas Free sin cliente de Stripe pueden abrir los planes; las cuentas sin facturación ya no muestran un enlace de cobro no disponible.",
        },
      },
    },
    "v0.4.4": {
      title: "Cuentas por correo y planes anuales",
      summary: "Pinar Cloud Free ahora comienza con acceso por correo. Pro tiene un único precio anual, con retención, almacenamiento y complementos más claros.",
      changes: {
        "email-first-cloud": {
          title: "Acceso por correo a Cloud",
          description: "Crea una cuenta Free o entra con un código de seis dígitos enviado por correo. Se bloquean los dominios temporales, se aceptan los dominios propios y la extensión deja de generar códigos temporales de acceso.",
        },
        "annual-only-pricing": {
          title: "Un solo plan Pro anual",
          description: "Las nuevas suscripciones Pro cuestan R$ 99 al año en Brasil o US$ 29 al año en otros países. Las suscripciones existentes conservan su precio. La retención Free en Cloud es de 30 días; Pro incluye 2 GB y 500 créditos iniciales de IA. Se retiran las ofertas mensual y Founder, y las notas legales de precios pasan al pie de página.",
        },
      },
    },
    "v0.4.3": {
      title: "Versión sin la etiqueta de lugar",
      summary: "Configuración muestra solo el número de versión. La dirección ya indica si estás en la nube o en este equipo.",
      changes: {
        "version-without-runtime-badge": {
          title: "La etiqueta Nube junto a la versión desaparece",
          description: "Acerca de ya no repite Nube o Local junto a la versión. La dirección del sitio ya muestra cuál de los dos estás usando.",
        },
      },
    },
    "v0.4.2": {
      title: "La extensión sigue conectada",
      summary:
        "La extensión ya no muestra Unauthorized cuando el navegador también tiene una sesión del sitio de Pinar.",
      changes: {
        "extension-session-isolation": {
          title: "El acceso de la extensión es independiente del sitio",
          description:
            "El almacenamiento remoto usa la credencial de la propia extensión. La sesión del sitio solo se usa cuando la extensión no envió la suya, así que un inicio de sesión antiguo del sitio no bloquea la extensión.",
        },
      },
    },
    "v0.4.1": {
      title: "Créditos de IA sostenibles y almacenamiento ajustado",
      summary:
        "Pro ahora comienza con un saldo único de 500 créditos de IA de Pinar Cloud y 2 GB de almacenamiento en la nube. Los adicionales son más pequeños y claros, y conservan una validez de 12 meses sin reposición mensual de créditos.",
      changes: {
        "sustainable-ai-credits": {
          title: "500 créditos iniciales de IA de Pinar Cloud",
          description:
            "La primera suscripción Pro concede 500 créditos de IA de Pinar Cloud una sola vez. La transcripción de voz usa un crédito hasta 60 segundos y dos entre 61 y 120 segundos; los créditos adicionales vienen en paquetes de 500 válidos por 12 meses.",
        },
        "right-sized-storage": {
          title: "2 GB en Pro, con adicionales de 1 GB y 5 GB",
          description:
            "Pro incluye 2 GB de almacenamiento en la nube. Los paquetes disponibles pasan a ser de 1 GB y 5 GB, acumulables y válidos por 12 meses, mientras que las compras anteriores de 5 GB y 20 GB siguen respetándose.",
        },
        "storage-expiry-protection": {
          title: "Un camino claro cuando vence el almacenamiento",
          description:
            "Si el uso supera la cuota restante, las nuevas cargas se pausan al vencer el almacenamiento. El excedente recibe 30 días de gracia y sigue recuperable hasta el día 90 antes de ser elegible para un proceso de limpieza auditado por separado.",
        },
      },
    },
    "v0.4.0": {
      title: "Captura continua, revisión unificada e IA en cada pin",
      summary:
        "Una sesión de captura ahora te acompaña entre páginas y guarda cada captura de pantalla y pin como un único registro. La revisión está unificada en el visor, la oferta Founder se retiró y los pins incorporan estructura, evidencia técnica y acciones de IA.",
      changes: {
        "continuous-capture-session": {
          title: "Una sesión continua entre páginas",
          description:
            "Fija contenido en una página, sigue navegando y termina una sola vez. Pinar captura cada pin antes de navegar, conserva la numeración entre páginas y guarda todo el recorrido como una sesión, sin slots de lote.",
        },
        "unified-session-review": {
          title: "Revisa todas las pantallas y pins juntos",
          description:
            "Las sesiones con varias páginas se abren en un único visor con paneo y zoom, con todas las anotaciones en el panel lateral. Tab revisa la captura activa, Esc oculta la barra y las sesiones guardadas permanecen en el visor.",
        },
        "founder-retired": {
          title: "Oferta Founder retirada",
          description:
            "Las nuevas compras ofrecen solo Free y Pro. Como no hay suscriptores Founder, la migración elimina la oferta y se detiene para un tratamiento explícito si encuentra una cuenta, compra, concesión, captura o reserva activa Founder inesperada.",
        },
        "element-structure": {
          title: "Estructura en cada pin de elemento",
          description:
            "Cada pin de elemento guarda su árbol HTML, los estilos computados no predeterminados, fuentes, iconos y elementos circundantes. El visor lo muestra en Estructura, y viaja en el bloque pinar-visual-context.",
        },
        "technical-evidence": {
          title: "Evidencia técnica",
          description:
            "Los errores de consola, las peticiones fallidas y el entorno observados mientras fijabas pins se listan con el pin, clasificados como Tras la interacción o Misma página. Nada se infiere y no se gasta ningún crédito de Pinar Cloud.",
        },
        "pin-diagnosis": {
          title: "Diagnosticar un pin en Pinar Cloud (3 créditos)",
          description:
            "La IA explica la causa probable del pin a partir de su estructura y propone una corrección CSS con un nivel de confianza. Acéptala, edítala o descártala; solo los diagnósticos aceptados se quedan con el pin.",
        },
        "save-as-component": {
          title: "Guardar un pin como componente en Pinar Cloud (10 créditos)",
          description:
            "Convierte un elemento capturado en HTML + CSS, React + Tailwind o Preact + htm, con archivos, dependencias, notas de fidelidad, previsualización, descarga en ZIP y StackBlitz.",
        },
        "step-recording": {
          title: "Graba y organiza pasos de reproducción",
          description:
            "Pulsa G en la página para grabar clics, escritura, desplazamiento y navegación. Vuelve a abrir Pinar, fija y copia para adjuntar la línea temporal; G de nuevo la descarta. El visor convierte la grabación en pasos escritos concisos para tu agente local.",
        },
        "collection-design-system": {
          title: "Sistema de diseño de una colección en Pinar Cloud (15 créditos)",
          description:
            "Extrae los colores, tipografía, espaciado, radios y sombras compartidos por los pins de una colección. Expórtalo como variables CSS, un tema Tailwind, tokens W3C o DESIGN.md.",
        },
        "windows-tray-icon": {
          title: "Icono del tray de Windows nítido",
          description:
            "El icono del área de notificación se renderiza al tamaño que pide la escala de pantalla, así que ya no se ve borroso al 125%, 150% o 200%.",
        },
      },
    },
    "v0.3.6": {
      title: "La comprobación de actualización del tray es visible",
      summary:
        "La app de la barra de menú muestra Buscando actualizaciones, Está actualizado o Error al buscar actualizaciones, cada uno con una cuenta atrás de 10 segundos hasta volver a Buscar actualizaciones.",
      changes: {
        "tray-update-status": {
          title: "Estado de la comprobación en el tray",
          description:
            "Buscar actualizaciones muestra Buscando actualizaciones mientras corre. Si ya estás al día, dice Está actualizado (10s). Si falla, dice Error al buscar actualizaciones (10s). Ambos cuentan atrás y vuelven a Buscar actualizaciones. Un clic durante la cuenta vuelve a comprobar.",
        },
      },
    },
    "v0.3.5": {
      title: "Pestaña Cuenta, plan único solo Founder, captura copia antes",
      summary:
        "La pestaña Cuenta de la extensión es una franja de código en una línea. El plan único es solo Founder. La captura copia los comentarios en cuanto están listos, y Alt+Enter funciona como Ctrl+Enter.",
      changes: {
        "account-tab-options": {
          title: "Franja de código en Cuenta",
          description:
            "Las instalaciones Free generan un código temporal en una fila de iconos, con la cuenta atrás bajo el campo. Las cuentas de pago muestran correo y plan; Salir es outline; Gestionar suscripción solo en Pro.",
        },
        "lifetime-folded-into-founder": {
          title: "Lifetime es Founder",
          description:
            "El plan de pago único es solo Pinar Founder. El checkout sigue aceptando el metadata antiguo lifetime_founder. No hay etiqueta, env ni alias de Price Lifetime.",
        },
        "capture-copy-sooner": {
          title: "Copiar antes de guardar la captura",
          description:
            "Ctrl+Enter, Command+Enter o Alt+Enter copia comentarios y localizadores primero, mientras el auxiliar aún guarda la captura. El progreso ya no se queda en 80% cuando el pegado ya está listo.",
        },
      },
    },
    "v0.3.4": {
      title: "Políticas aceptadas al continuar",
      summary:
        "Pagar en Planes o verificar el código de la cuenta acepta los Términos, la Política de privacidad y el Uso aceptable vigentes. No hay un diálogo extra.",
      changes: {
        "checkout-policy-acceptance": {
          title: "Pagar es aceptar",
          description:
            "Iniciar un checkout de pago en Planes registra los Términos, la Política de privacidad y el Uso aceptable vigentes. El diálogo extra desaparece.",
        },
        "sign-in-policy-acceptance": {
          title: "Entrar es aceptar",
          description:
            "Verificar el código de la cuenta por correo registra las mismas políticas vigentes. El paso extra de aceptar desaparece. Free remoto sigue aceptando en las opciones de la extensión.",
        },
      },
    },
    "v0.3.3": {
      title: "Menú de cuenta local y Free sin IA",
      summary:
        "El workspace local usa el mismo popover de cuenta que Free. Inicio vive en ese menú, y Free ya no incluye créditos ni resúmenes de IA.",
      changes: {
        "local-account-menu": {
          title: "Menú de cuenta local",
          description:
            "El pie del workspace local ahora abre el mismo popover de cuenta que Free. Inicio está dentro del menú. Cerrar sesión desaparece en local, porque no hay sesión en la nube que abandonar.",
        },
        "free-without-ai": {
          title: "Free sin IA",
          description:
            "Free deja de conceder créditos de IA y de mostrar el resumen con IA. Los resúmenes quedan en Pro, Founder y Lifetime. Planes y ayuda reflejan ese límite.",
        },
      },
    },
    "v0.3.2": {
      title: "Instalador de Windows completo",
      summary:
        "La descarga de Windows ahora es el ZIP completo del Setup. Extrae y ejecuta Pinar-Setup.exe junto a la carpeta .installer.",
      changes: {
        "windows-setup-zip": {
          title: "ZIP completo del Setup en Windows",
          description:
            "GitHub Releases ahora publica win-x64-Pinar-Setup.zip, con Pinar-Setup.exe y el payload .installer juntos. El exe de 1,2 MB ya no se lista, porque por sí solo no instala.",
        },
        "windows-help-links": {
          title: "Enlaces de instalación en Windows",
          description:
            "Ayuda y Opciones descargan el ZIP. Tras extraerlo, mantén la carpeta .installer junto a Pinar-Setup.exe y, si Windows muestra SmartScreen, continúa con Más información y Ejecutar de todas formas.",
        },
      },
    },
    "v0.3.1": {
      title: "Aplicación para Windows y portadas únicas de ayuda",
      summary:
        "Ejecuta Pinar desde el área de notificación de Windows, descarga el instalador Setup y abre artículos de ayuda con portada propia.",
      changes: {
        "windows-desktop-app": {
          title: "Aplicación de escritorio para Windows",
          description:
            "Pinar ahora incluye una aplicación de bandeja en Windows. Descarga win-x64-Pinar-Setup.exe, ejecuta el instalador e inicia el auxiliar local desde el área de notificación — el mismo flujo de captura local que en macOS.",
        },
        "unique-help-covers": {
          title: "Portadas únicas de ayuda",
          description:
            "Cada uno de los 27 artículos de ayuda tiene ahora su propia imagen de portada, para que las guías de instalación, primera captura, atajos y facturación ya no compartan captura.",
        },
        "windows-first-run-help": {
          title: "Ayuda en el primer arranque en Windows",
          description:
            "La guía de instalación ahora indica cómo continuar tras el bloqueo inicial de SmartScreen: abre “Más información” y elige “Ejecutar de todas formas”.",
        },
      },
    },
    "v0.3.0": {
      title: "Un espacio de trabajo y una captura más claros",
      summary:
        "Organiza colecciones en crecimiento, ajusta Pinar desde una sola área y revisa cada captura con información visual y ayuda más claras.",
      changes: {
        "workspace-organization": { title: "Organización del espacio de trabajo", description: "Las colecciones anidadas admiten bibliotecas mayores con una jerarquía más clara, navegación redimensionable, controles compactos y contexto de colección en la vista de todos los elementos." },
        "global-settings": { title: "Ajustes globales", description: "Un área dedicada reúne las preferencias generales, de captura, privacidad, interfaz, tema y detalle de copia en una experiencia coherente." },
        "capture-feedback": { title: "Información de captura más clara", description: "Las dimensiones de selección, el foco del comentario, las vistas previas, las regiones ocultas y el progreso al guardar hacen que la captura sea más fluida y predecible." },
        "help-center": { title: "Centro de ayuda mejorado", description: "Las guías de instalación y primera captura son más breves y claras, las imágenes se abren con zoom y los artículos largos resaltan la sección visible." },
      },
    },
    "v0.2.0": {
      title: "Lotes de captura y preferencias sincronizadas",
      summary:
        "Agrupa capturas de varias páginas en un solo prompt, guarda todas las preferencias en el servidor y usa Pinar en siete idiomas de principio a fin.",
      changes: {
        "capture-batches": {
          title: "Lotes de captura",
          description:
            "Pulsa Alt+Shift+B para agrupar las próximas capturas; pulsa de nuevo para finalizar y copiarlas como un solo prompt. Los lotes viven en una carpeta de la barra lateral, y Alt+Shift+X o el menú del icono cierra uno sin copiar.",
        },
        "server-preferences": {
          title: "Preferencias en el servidor",
          description:
            "Destino de captura, copia del lote, formato del handoff, claves de URL ocultas e idioma viven en el servidor y se sincronizan con la extensión. Ajustes suma secciones de Captura, Handoff y Privacidad.",
        },
        "localized-everywhere": {
          title: "Siete idiomas en todo",
          description:
            "La barra, el menú del icono y el prompt entregado al agente siguen el idioma elegido, junto con el espacio de trabajo y las Opciones.",
        },
        "progress-toolbar": {
          title: "Progreso en la barra",
          description:
            "Cmd+Enter convierte la barra en una barra de progreso - guardando, listo o error - y el obturador de la captura ahora dura dos fotogramas. Cerrar un lote informa el resultado con una notificación.",
        },
        "about-and-versioning": {
          title: "Acerca de y una sola versión",
          description:
            "Ajustes > Acerca de muestra qué es Pinar, su versión y las notas de la versión. Una sola versión del producto rige la app, el sitio y las etiquetas, y las compilaciones de producción salen solo de una etiqueta de release.",
        },
      },
    },
    "v0.1.5": {
      title: "Inicio fiable al iniciar sesión",
      summary:
        "Pinar.app ahora conserva la configuración de inicio de macOS sin recargar el agente innecesariamente.",
      changes: {
        "idempotent-login-setup": {
          title: "Configuración de inicio idempotente",
          description:
            "La bandeja comprueba si su LaunchAgent ya existe antes de configurarlo, y así evita un segundo arranque por RunAtLoad.",
        },
        "preference-preserved": {
          title: "Preferencia conservada",
          description:
            "La preferencia guardada de Iniciar al iniciar sesión permanece intacta, sin ciclos de unload/reload en un arranque normal.",
        },
      },
    },
    "v0.1.4": {
      title: "Arranque serializado de la bandeja en macOS",
      summary:
        "Los hooks de agente concurrentes ya no pueden crear instancias duplicadas de Pinar.app ni iconos fantasma en el Dock.",
      changes: {
        "single-app-instance": {
          title: "Una sola instancia de la app",
          description:
            "Un bloqueo atómico por PID deja la bandeja en ejecución como propietaria mientras un arranque duplicado termina de forma limpia.",
        },
        "coordinated-hooks": {
          title: "Hooks coordinados",
          description:
            "Los hooks de sesión y el instalador ahora serializan el arranque de la bandeja y esperan a que esté lista, en lugar de competir entre sí.",
        },
      },
    },
    "v0.1.3": {
      title: "Flujos más precisos de cuenta y captura en iframe",
      summary:
        "La gestión de cuenta, el apuntado a iframes, la deduplicación de subidas, la navegación pública y la protección contra arranques duplicados se pulieron juntos.",
      changes: {
        "nested-iframe-locators": {
          title: "Localizadores en iframes anidados",
          description:
            "Los caminos DOM capturados ahora conservan cada límite de frame, de modo que los pins dentro de iframes anidados se localizan con más precisión.",
        },
        "single-flight-uploads": {
          title: "Subidas en un solo vuelo",
          description:
            "Las peticiones de captura repetidas comparten una sola subida en curso, y así evitan sesiones duplicadas y condiciones de carrera.",
        },
        "account-clarity": {
          title: "Cuenta más clara",
          description:
            "La pantalla de cuenta de la extensión ahora deja el plan, el almacenamiento, la facturación y el consentimiento legal más fáciles de entender y gestionar.",
        },
        "duplicate-launch-guard": {
          title: "Protección contra arranques duplicados",
          description:
            "Los hooks de sesión del agente detectan una bandeja de macOS ya en ejecución antes de intentar abrir otra instancia.",
        },
      },
    },
    "v0.1.2": {
      title: "Pinar.app para macOS",
      summary:
        "La experiencia local de Pinar pasó a una app nativa en la barra de menús, con un helper integrado, control de inicio de sesión y actualizaciones desde GitHub.",
      changes: {
        "native-menu-bar-app": {
          title: "App nativa en la barra de menús",
          description:
            "Abre el espacio de trabajo, inicia o detén el servidor local, consulta su puerto activo y controla Iniciar al iniciar sesión desde Pinar.app.",
        },
        "bundled-local-helper": {
          title: "Helper local incluido",
          description:
            "La app crea el directorio local de Pinar, ejecuta el helper y registra los hooks de los agentes de IA compatibles sin instalar un daemon aparte.",
        },
        "automatic-updates": {
          title: "Actualizaciones automáticas",
          description:
            "La app comprueba artefactos firmados publicados en GitHub Releases y rechaza downgrades accidentales.",
        },
        "unified-macos-installer": {
          title: "Instalador unificado de macOS",
          description:
            "El instalador público ahora descarga, instala y abre Pinar.app como el producto local compatible en macOS.",
        },
      },
    },
    "v0.1.1": {
      title: "Captura visual, espacio de trabajo en la nube y Founder",
      summary:
        "La primera versión etiquetada del producto conectó las anotaciones del navegador con espacios de trabajo locales y en la nube, handoffs a agentes de IA, compartir, planes y controles de privacidad.",
      changes: {
        "element-and-area-capture": {
          title: "Captura de elementos y áreas",
          description:
            "Fija uno o varios elementos DOM o áreas libres, escribe comentarios, captura screenshots y copia un paquete estructurado desde Chrome.",
        },
        "local-helper-and-agent-hooks": {
          title: "Helper local y hooks de agentes",
          description:
            "Un helper en loopback guarda screenshots e historial, mientras que los hooks de sesión instalados dejan listos a los agentes de código compatibles para recibir el contexto de Pinar.",
        },
        "cloud-workspace-and-sharing": {
          title: "Espacio de trabajo en la nube y compartir",
          description:
            "Llegaron juntos las cuentas sin contraseña, los proyectos, las colecciones anidadas, los visores de captura y los enlaces no listados de sesión, proyecto y colección.",
        },
        "plans-ai-and-storage": {
          title: "Planes, IA y almacenamiento",
          description:
            "Free, Pro y el acceso limitado Founder introdujeron retención en la nube, cuotas de almacenamiento, resúmenes de IA, suscripciones y paquetes opcionales de créditos o almacenamiento.",
        },
        "privacy-and-legal-controls": {
          title: "Controles de privacidad y legales",
          description:
            "La redacción de campos sensibles, las máscaras manuales, el consentimiento versionado y las políticas de servicio publicadas establecieron el límite de seguridad de la nube.",
        },
      },
    },
  },
} satisfies ReleaseLocale;

export default locale;
