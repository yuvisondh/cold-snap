# Interiors

Connected indoor routes: floors, walls, stairs, doors, lifts and what stands along them. `data/build_interiors.py` makes the plan from OpenStreetMap and City data, `shell.ts` turns it into rooms.

## What is true and what is not

- **Direction signs** agree with our own map of paths, and `signs.test.ts` checks every line. Nobody has checked them on site, and where they hang is our own choice.
- **Doors along corridors**, furniture, posters and food counters are decoration. They follow a pattern, not a plan.
- **Room numbers** are not shown. One comes back only where a named list gives it and the door stands where it really is.
- Nothing written indoors may read like a fact that nobody has checked: no day, hour, price or name (`sheet.test.ts`).
