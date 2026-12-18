import type { JhaStep } from "@shared/safety";

/**
 * Spanish text for the JHA templates and toolbox talk topics in shared/safety.ts, keyed the same way. When the
 * screen is in Spanish, picking a template fills the form with this text instead; PPE and permit choices stay
 * as stored keys and are only translated on screen. OSHA citations are kept as written.
 */
export const JHA_TEMPLATES_ES: Record<
  string,
  { title: string; steps: JhaStep[] }
> = {
  erect: {
    title: "Montar columnas y vigas",
    steps: [
      {
        step: "Revisar anclas y zapatas antes de parar columnas",
        hazards:
          "La columna se voltea; anclas reparadas o faltantes sin aprobación del ingeniero (EOR)",
        controls:
          "Mínimo 4 anclas por columna (1926.755); aviso por escrito del GC de que el concreto alcanzó su resistencia; reparaciones aprobadas antes del montaje",
      },
      {
        step: "Estrobar e izar piezas",
        hazards:
          "Falla del aparejo; la carga se columpia; gente debajo de la carga",
        controls:
          "El aparejador calificado inspecciona el aparejo antes de cada turno; cabos guía; nadie debajo de una carga suspendida; izaje múltiple de 5 piezas máximo (1926.753(e))",
      },
      {
        step: "Conectar piezas en altura",
        hazards: "Caídas desde el punto de conexión",
        controls:
          "Conectores amarrados arriba de 2 pisos o 30 pies (1926.760(b)); 100% amarrados todos los demás arriba de 15 pies; retráctil (SRL) anclado arriba",
      },
      {
        step: "Hacer la conexión inicial antes de soltar la carga",
        hazards: "La pieza se cae al soltar el cable de la grúa",
        controls:
          "Mínimo 2 tornillos por conexión, apretados con llave, antes de soltar (1926.756(a))",
      },
    ],
  },
  boltup: {
    title: "Atornillar, plomear y dar torque",
    steps: [
      {
        step: "Llegar a la conexión desde un elevador o la viga",
        hazards: "Caídas; el elevador se voltea en terreno disparejo",
        controls:
          "Operador capacitado en MEWP; amarrarse dentro de la canasta; revisar el terreno y los estabilizadores",
      },
      {
        step: "Usar llaves de impacto y tensar tornillos",
        hazards:
          "Machucones en manos y dedos; caída de herramienta y tornillos; ruido",
        controls:
          "Herramienta amarrada; bolsas para tornillos; acordonar la zona de caída abajo; protección auditiva",
      },
      {
        step: "Plomear con cables y tirfor (come-along)",
        hazards: "El cable o el anclaje falla bajo tensión",
        controls:
          "Solo herrajes con capacidad marcada; no pararse en la línea del cable; quitar los vientos solo según la secuencia del EOR",
      },
    ],
  },
  deck: {
    title: "Subir e instalar lámina (deck)",
    steps: [
      {
        step: "Bajar los paquetes de lámina",
        hazards:
          "Paquetes sobrecargados o sin asegurar; paquetes sobre estructura sin atornillar",
        controls:
          "Bajarlos solo sobre estructura con todos los tornillos puestos; paquete sobre un apoyo; asegurarlos contra el viento al final del turno",
      },
      {
        step: "Tender y fijar la lámina en la zona controlada de deck (CDZ)",
        hazards: "Caídas por huecos o por el borde de avance",
        controls:
          "CDZ solo entre 15 y 30 pies, máximo 90 por 90 pies, solo laminadores capacitados (1926.760(c)); tapar y marcar los huecos de inmediato",
      },
      {
        step: "Soldar o atornillar la lámina",
        hazards: "Quemaduras; destello del arco; fuego abajo",
        controls:
          "Permiso de trabajo en caliente; vigía de fuego abajo 30 minutos después; extintor a la mano",
      },
    ],
  },
  weld: {
    title: "Soldadura y corte en campo",
    steps: [
      {
        step: "Instalar la máquina de soldar y los cables",
        hazards: "Descarga eléctrica; tropiezos con los cables",
        controls:
          "Revisar que los cables no estén dañados; tierra en la pieza de trabajo; pasar los cables fuera de los pasillos",
      },
      {
        step: "Soldar o cortar en la conexión",
        hazards: "Fuego; quemaduras; humos; destello del arco a otros",
        controls:
          "Permiso de trabajo en caliente; quitar o tapar material combustible a 35 pies; vigía de fuego; mamparas para quien pase; ventilación o respirador",
      },
    ],
  },
};

export const TOOLBOX_TOPICS_ES: Record<
  string,
  { title: string; points: string }
> = {
  fall_subpart_r: {
    title: "Protección contra caídas en montaje de acero",
    points:
      "• Arriba de 15 pies, todo el que no esté conectando o laminando en una CDZ va amarrado.\n• Conectores: amarrados arriba de 2 pisos o 30 pies, y capacitados como conectores.\n• Revisa tu arnés, retráctil y anclaje cada turno. Saca de uso lo dañado.\n• Conoce el plan de rescate: quién va, con qué y qué tan rápido. El trauma por suspensión empieza en minutos.",
  },
  suspended_loads: {
    title: "Trabajo bajo cargas suspendidas",
    points:
      "• Nadie debajo de una carga salvo quien la conecta o la engancha.\n• Planea la ruta para que las cargas no pasen sobre la gente (1926.753(d)).\n• Usa cabos guía y no te metas en el radio de giro.\n• Si ves a alguien debajo de la carga, para el izaje.",
  },
  rigging: {
    title: "Inspección del aparejo",
    points:
      "• El aparejador calificado inspecciona eslingas, grilletes y ganchos antes de cada turno.\n• Saca de uso eslingas cortadas, dobladas, aplastadas, quemadas o sin etiqueta.\n• Conoce el ángulo de la eslinga: entre más bajo el ángulo, más carga en cada pierna.\n• Izaje múltiple (árbol de navidad): 5 piezas máximo y solo con cuadrilla capacitada (1926.753(e)).",
  },
  hand_signals: {
    title: "Señales de mano para la grúa y el señalero",
    points:
      "• Un señalero calificado por izaje; todos saben quién es.\n• Cualquiera puede dar la señal de paro de emergencia.\n• Repasa las señales estándar con el operador antes del primer izaje.\n• Si pierdes la vista o el radio: para.",
  },
  anchor_rods: {
    title: "Anclaje y estabilidad de columnas",
    points:
      "• Mínimo 4 anclas por columna (1926.755).\n• No se monta hasta que el GC confirme por escrito que las zapatas tienen su resistencia.\n• Cualquier reparación o cambio de anclas necesita aprobación del EOR antes de parar.\n• Vientos o contravientos según el plan de montaje, y nunca quitarlos antes de tiempo.",
  },
  bolting: {
    title: "Conexiones iniciales y atornillado",
    points:
      "• Mínimo 2 tornillos por conexión, apretados con llave, antes de soltar el cable de la grúa.\n• En conexiones dobles en columna, asiento o tornillo provisional para que un lado quede conectado.\n• Bolsas para tornillos y herramienta amarrada: no se cae nada.\n• Acordona la zona de caída debajo del atornillado.",
  },
  decking: {
    title: "Zona controlada de deck (CDZ)",
    points:
      "• CDZ solo entre 15 y 30 pies, y no más grande de 90 por 90 pies.\n• Solo laminadores capacitados dentro de la zona; los demás afuera.\n• En el borde de avance, máximo 3,000 pies cuadrados de lámina sin fijar.\n• Tapa y marca los huecos en cuanto se corten.",
  },
  hot_work: {
    title: "Trabajo en caliente y vigía de fuego",
    points:
      "• No se suelda ni se corta sin permiso de trabajo en caliente.\n• Quita o tapa lo combustible a 35 pies, también abajo del trabajo.\n• El vigía de fuego se queda 30 minutos después de terminar.\n• Extintor a la mano de cada soldador.",
  },
  heat: {
    title: "Enfermedades por calor",
    points:
      "• Agua, descanso, sombra: toma como una taza cada 15 a 20 minutos.\n• Los nuevos y los que regresan necesitan tiempo para acostumbrarse al calor.\n• Señales: calambres, mareo, confusión, no sudar. Si hay confusión, llama al 911.\n• Cuida a tu compañero, sobre todo en altura.",
  },
  ladders: {
    title: "Escaleras y acceso",
    points:
      "• Escaleras de extensión 3 pies arriba del descanso y amarradas.\n• Tres puntos de apoyo; nada en las manos al subir.\n• Revisa que no esté dañada antes de usarla; etiqueta y saca de uso una escalera mala.\n• Usa el elevador o las escaleras fijas cuando se pueda.",
  },
  housekeeping: {
    title: "Orden y limpieza en la losa y el patio de material",
    points:
      "• Mantén los pasillos libres de tornillos, desperdicio y cables.\n• Estiba el acero sobre polines para que no ruede.\n• Asegura el material suelto contra el viento al final del día.\n• La basura al bote, no por el borde.",
  },
  power_lines: {
    title: "Grúas cerca de líneas eléctricas",
    points:
      "• Ubica las líneas y su voltaje antes de instalar la grúa.\n• Mantén 20 pies de líneas de hasta 350 kV salvo que la compañía de luz las desenergice (1926.1408).\n• Un vigía dedicado cuida la distancia en cada izaje cerca de líneas.\n• Si la grúa toca una línea, quédate arriba salvo que haya fuego; salta lejos, nunca bajes caminando.",
  },
};
