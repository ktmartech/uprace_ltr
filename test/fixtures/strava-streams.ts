/**
 * Bộ fixture phản hồi `/api/v3/activities/{id}/streams?key_by_type=true` cho T2.11:
 * 1. `GENUINE_RUNNER_STREAM`: chạy ngoài trời tự nhiên 5 phút (61 mẫu mỗi 5s), nhịp tim khởi động tăng dần & bám vận tốc trễ 15s, cadence đều.
 * 2. `MOTORBIKE_CHEAT_STREAM`: phóng xe tốc độ 10 m/s suốt 90s, cadence = 0, HR phẳng 76 bpm, kèm 3 cú nhảy GPS > 12 m/s.
 * 3. `UNIFORM_CRUISE_STREAM`: tốc độ phẳng tuyệt đối 3.5 m/s (speed_cv = 0) + 20% thời gian đứng yên ở cuối.
 */

export const RAW_LATLNG_CANARY: [number, number] = [10.779123, 106.703456];

function buildGenuineRunnerStream() {
	const count = 61; // 0..300s (bước 5 giây)
	const time: number[] = [];
	const distance: number[] = [];
	const velocitySmooth: number[] = [];
	const heartrate: number[] = [];
	const cadence: number[] = [];
	const altitude: number[] = [];
	const latlng: [number, number][] = [];
	const moving: boolean[] = [];

	let dist = 0;
	let lat = RAW_LATLNG_CANARY[0];
	let lng = RAW_LATLNG_CANARY[1];

	// Tạo sóng vận tốc tự nhiên 2.8 .. 3.8 m/s
	const speeds: number[] = [];
	for (let i = 0; i < count; i++) {
		const t = i * 5;
		const wave = Math.sin(t / 25) * 0.45 + Math.cos(t / 15) * 0.15;
		speeds.push(Number((3.25 + wave).toFixed(3)));
	}

	for (let i = 0; i < count; i++) {
		const t = i * 5;
		const v = speeds[i] ?? 3.2;
		if (i > 0) {
			dist += v * 5;
			// Dịch chuyển ~16 m mỗi 5 giây (~0.000145 độ vĩ tuyến)
			lat = Number((lat + (v * 5) / 111_320).toFixed(6));
			lng = Number((lng + 0.00004).toFixed(6));
		}

		// HR trễ ~15s (3 mẫu) so với vận tốc + hiệu ứng khởi động tăng dần trong 150s đầu
		const laggedSpeed = speeds[Math.max(0, i - 3)] ?? 3.0;
		const warmupFactor = Math.min(1, t / 140);
		const hr = Math.round(90 + warmupFactor * (35 + (laggedSpeed - 2.6) * 28));

		time.push(t);
		distance.push(Number(dist.toFixed(2)));
		velocitySmooth.push(v);
		heartrate.push(hr);
		cadence.push(86 + (i % 4));
		altitude.push(Number((10 + Math.sin(i / 5) * 2).toFixed(1)));
		latlng.push(i === 0 ? [...RAW_LATLNG_CANARY] : [lat, lng]);
		moving.push(true);
	}

	return {
		time: { data: time },
		distance: { data: distance },
		velocity_smooth: { data: velocitySmooth },
		heartrate: { data: heartrate },
		cadence: { data: cadence },
		altitude: { data: altitude },
		latlng: { data: latlng },
		moving: { data: moving },
	};
}

function buildMotorbikeCheatStream() {
	const count = 49; // 0..240s (bước 5 giây = 4 phút)
	const time: number[] = [];
	const distance: number[] = [];
	const velocitySmooth: number[] = [];
	const heartrate: number[] = [];
	const cadence: number[] = [];
	const latlng: [number, number][] = [];
	const moving: boolean[] = [];

	let dist = 0;
	let lat = RAW_LATLNG_CANARY[0];
	const lng = RAW_LATLNG_CANARY[1];

	for (let i = 0; i < count; i++) {
		const t = i * 5;
		// Từ giây 30..120 (90s) phóng 10.0 m/s (36 km/h > max_peak_speed_60s_ms = 8 m/s)
		const v = t >= 30 && t <= 120 ? 10.0 : 3.2;
		if (i > 0) {
			dist += v * 5;
			// Tạo 3 cú nhảy GPS > 100 m trong 5 giây (> 20 m/s > ngưỡng 12 m/s) tại mẫu 10, 20, 30
			const jumpDeg = i === 10 || i === 20 || i === 30 ? 0.0012 : 0.00014;
			lat = Number((lat + jumpDeg).toFixed(6));
		}

		time.push(t);
		distance.push(Number(dist.toFixed(2)));
		velocitySmooth.push(v);
		heartrate.push(76); // Tim nghỉ phẳng hoàn toàn
		cadence.push(0); // Không có nhịp bước chân
		latlng.push([lat, lng]);
		moving.push(true);
	}

	return {
		time: { data: time },
		distance: { data: distance },
		velocity_smooth: { data: velocitySmooth },
		heartrate: { data: heartrate },
		cadence: { data: cadence },
		latlng: { data: latlng },
		moving: { data: moving },
	};
}

function buildUniformCruiseStream() {
	// 100 mẫu mỗi 10s = 1000s: 800s đầu chạy đều tăm tắp 4.0 m/s (3200 m), 200s cuối đứng yên (moving=false)
	const count = 101;
	const time: number[] = [];
	const distance: number[] = [];
	const velocitySmooth: number[] = [];
	const moving: boolean[] = [];

	let dist = 0;
	for (let i = 0; i < count; i++) {
		const t = i * 10;
		const isMoving = i === 0 || t <= 800;
		const v = isMoving ? 4.0 : 0;
		if (i > 0) {
			dist += v * 10;
		}
		time.push(t);
		distance.push(dist);
		velocitySmooth.push(v);
		moving.push(i === 0 ? true : isMoving);
	}

	return {
		time: { data: time },
		distance: { data: distance },
		velocity_smooth: { data: velocitySmooth },
		moving: { data: moving },
	};
}

export const GENUINE_RUNNER_STREAM = buildGenuineRunnerStream();
export const MOTORBIKE_CHEAT_STREAM = buildMotorbikeCheatStream();
export const UNIFORM_CRUISE_STREAM = buildUniformCruiseStream();
