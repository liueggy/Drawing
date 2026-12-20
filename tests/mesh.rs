use drawing::Model;
use std::collections::HashMap;
#[test]
fn watertight_with_outward_normals() {
    for model in [
        Model::default(),
        Model {
            width: 80.,
            depth: 54.,
            radius: 10.,
            hole: 5.,
            inset: 6.,
            ..Model::default()
        },
        Model {
            width: 160.,
            depth: 100.,
            radius: 1.,
            inset: 10.,
            cover: 1.,
            ..Model::default()
        },
    ] {
        for id in 0..3 {
            let bytes = model.stl(id).unwrap();
            let n = u32::from_le_bytes(bytes[80..84].try_into().unwrap()) as usize;
            assert_eq!(bytes.len(), 84 + 50 * n);
            let mut edges = HashMap::new();
            let mut volume = 0.;
            for face in bytes[84..].as_chunks::<50>().0.iter() {
                let f: Vec<f64> = face[..48]
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|b| f32::from_le_bytes(*b) as f64)
                    .collect();
                assert!(f.iter().all(|x| x.is_finite()));
                let a = &f[3..6];
                let b = &f[6..9];
                let c = &f[9..];
                let mut cross = [0.; 3];
                for (i, v) in cross.iter_mut().enumerate() {
                    let j = (i + 1) % 3;
                    let k = (i + 2) % 3;
                    *v = (b[j] - a[j]) * (c[k] - a[k]) - (b[k] - a[k]) * (c[j] - a[j]);
                    volume += a[i] * (*v) / 6.;
                }
                assert!(cross.iter().zip(&f).map(|(v, n)| v * n).sum::<f64>() > 0.);
                for i in 0..3 {
                    let point = |j: usize| &face[j * 12 + 12..j * 12 + 24];
                    *edges.entry((point(i), point((i + 1) % 3))).or_insert(0) += 1;
                }
            }
            let bad = edges
                .iter()
                .filter(|&(&(a, b), &count)| count != 1 || !edges.contains_key(&(b, a)))
                .count();
            assert_eq!(bad, 0, "part {id}");
            let p = model.part(id).unwrap();
            assert!((volume / (p.area * p.thickness) - 1.).abs() < 0.0002);
        }
    }
}
#[test]
fn dimensions_and_holes() {
    let m = Model::default();
    for i in 0..3 {
        let dxf = String::from_utf8(m.dxf(i).unwrap()).unwrap();
        assert_eq!(dxf.matches("CIRCLE").count(), if i == 0 { 5 } else { 4 });
        assert!(dxf.contains("10\r\n43\r\n20\r\n25\r\n40\r\n1.6"));
    }
    assert!(m.part(3).is_err());
    assert!(
        Model {
            width: f64::NAN,
            ..m
        }
        .stl(1)
        .is_err()
    );
    assert!(Model { hole: 12., ..m }.dxf(1).is_err());
}
