/** Môn đi bằng chân (chạy, đi bộ, leo núi). Dùng chung cho rule engine, mapper và API. */
export function isFootSportType(sportType: string): boolean {
	const norm = sportType.trim().toLowerCase();
	return (
		norm === "run" ||
		norm === "trailrun" ||
		norm === "virtualrun" ||
		norm === "walk" ||
		norm === "hike" ||
		norm === "snowshoe"
	);
}
