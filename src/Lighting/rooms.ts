export const FLOORS = ["Rez-de-chaussée", "Étage", "Cave"] as const;

export interface LightingRoom {
  id: string;
  label: string;
  floor: (typeof FLOORS)[number];
  position: readonly [number, number, number];
  yaw: number;
  lights: Readonly<Record<string, string>>;
}

export const ROOMS: readonly LightingRoom[] = [
  {
    id: "entrance",
    label: "Entrée",
    floor: FLOORS[0],
    position: [0.5, 0, 4.5],
    yaw: -1.57,
    lights: {
      entrance_suspendu: "Suspension",
      entrance_wall: "Applique 1",
      entrance_wall001: "Applique 2",
      entrance_wall002: "Applique 3",
      entrance_wall003: "Applique 4",
      entrance_wall004: "Applique 5",
      entrance_wall005: "Applique 6",
      entrance_wall006: "Applique 7",
      entrance_wall007: "Applique 8",
    },
  },
  {
    id: "living",
    label: "Salon",
    floor: FLOORS[0],
    position: [-3.1, 0, 4.5],
    yaw: 0,
    lights: {
      salon_lustre: "Lustre",
      salon_wall: "Applique 1",
      salon_wall001: "Applique 2",
    },
  },
  {
    id: "kitchen",
    label: "Cuisine",
    floor: FLOORS[0],
    position: [-3.09, 0, -2.35],
    yaw: 3.14,
    lights: {
      cuisine_suspendu: "Suspension",
      cuisine_wall: "Applique 1",
      cuisine_wall001: "Applique 2",
    },
  },
  {
    id: "dining",
    label: "Salle à manger",
    floor: FLOORS[0],
    position: [0.85, 0, -1.6],
    yaw: 3.14,
    lights: {},
  },
  {
    id: "inter",
    label: "Couloir du bas",
    floor: FLOORS[0],
    position: [1.9, 0, 0.4],
    yaw: 1.99,
    lights: {
      inter_wall: "Applique 1",
      inter_wall001: "Applique 2",
      inter_wall002: "Applique 3",
      inter_wall003: "Applique 4",
    },
  },
  {
    id: "utility",
    label: "Buanderie",
    floor: FLOORS[0],
    position: [-4.43, 0, -3.92],
    yaw: 0,
    lights: {},
  },
  {
    id: "office",
    label: "Bureau",
    floor: FLOORS[0],
    position: [0.85, 0, -4.27],
    yaw: 0.65,
    lights: { bureau_chevetHigh: "Lampe du bureau" },
  },
  {
    id: "mannequins",
    label: "Salle des mannequins",
    floor: FLOORS[0],
    position: [2.91, 0, 1.09],
    yaw: -1.8,
    lights: { salleMannequin_suspendu: "Suspension" },
  },
  {
    id: "stairs",
    label: "Pied de l’escalier",
    floor: FLOORS[0],
    position: [3.1, 0, -1.15],
    yaw: 0,
    lights: { stairs_suspendu: "Suspension" },
  },
  {
    id: "bedroom",
    label: "Chambre de départ",
    floor: FLOORS[1],
    position: [2.65, 3.095807, 4.9],
    yaw: 1.05,
    lights: { spawn_suspendu: "Suspension", spawn_chevet: "Lampe de chevet" },
  },
  {
    id: "hall",
    label: "Couloir",
    floor: FLOORS[1],
    position: [0.89, 3.095807, 1.75],
    yaw: 0,
    lights: {
      etageCouloir_wall001: "Applique 1",
      etageCouloir_wall002: "Applique 2",
      etageCouloir_wall003: "Applique 3",
      etageCouloir_wall004: "Applique 4",
      etageCouloir_wall008: "Applique 5",
      etageCouloir_wall009: "Applique 6",
    },
  },
  {
    id: "landing",
    label: "Palier",
    floor: FLOORS[1],
    position: [1.1, 3.095807, -2.75],
    yaw: 0,
    lights: {},
  },
  {
    id: "nurse",
    label: "Chambre de la nourrice",
    floor: FLOORS[1],
    position: [-2.46, 3.095807, -3.85],
    yaw: 2.85,
    lights: {
      nurse_suspendu001: "Suspension",
      nurse_chevalet: "Lampe du chevalet",
      nurse_chevaletHigh: "Lampe du chevalet haute",
    },
  },
  {
    id: "upperStairs",
    label: "Haut de l’escalier",
    floor: FLOORS[1],
    position: [4.57, 3.095807, -5.56],
    yaw: 3.14,
    lights: {},
  },
  {
    id: "exitCorridor",
    label: "Couloir de sortie",
    floor: FLOORS[0],
    position: [7, 0, 4.45],
    yaw: -1.57,
    lights: { ending_chevalet001: "Lampe de chevet" },
  },
  {
    id: "cellar",
    label: "Cave",
    floor: FLOORS[2],
    position: [2.95, -3.004849, -4.72],
    yaw: 0.6,
    lights: { cave_suspendu: "Suspension", cave_chevet: "Lampe de l’établi" },
  },
];
