// Roles for the client's professionals on a job (no imports, so the portal page can use it in the browser).
export const PRO_ROLES = [
  ["ARCHITECT", "Architect / designer"],
  ["STRUCTURAL_ENGINEER", "Structural engineer"],
  ["BUILDING_CONTROL", "Building control"],
  ["PARTY_WALL_SURVEYOR", "Party wall surveyor"],
  ["PLANNING_CONSULTANT", "Planning consultant"],
  ["KITCHEN_SUPPLIER", "Kitchen / bathroom supplier"],
  ["OTHER", "Other"],
] as const;
export type ProRole = (typeof PRO_ROLES)[number][0];
export const proRoleLabel = (r: string) => PRO_ROLES.find(([k]) => k === r)?.[1] ?? r;
