import type { DietOption } from "./types";

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export const DIET_OPTIONS: { value: DietOption; label: string; hint: string }[] = [
  { value: "veg", label: "Vegetarian", hint: "Veg dishes only" },
  { value: "eggetarian", label: "Eggetarian", hint: "Veg + egg dishes" },
  { value: "jain", label: "Jain", hint: "Jain-friendly veg only" },
  { value: "nonveg", label: "Non-Veg", hint: "All dishes allowed" },
];

export const COMMON_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;

export const STARTER_PROMPTS = [
  "Spicy veg food under ₹300, no peanuts",
  "Find top-rated Jain dinner near me",
  "Show quick open restaurants under 25 min",
  "High-protein non-veg biryani for two",
] as const;

export const ORDER_STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export const CANCELLABLE_ORDER_STATUSES = new Set(["PLACED", "ACCEPTED", "CONFIRMED"]);
