Deliberately violating files that mirror the real layout. scripts/test/arch.test.ts copies
this directory to a temp dir, runs dependency-cruiser with the real .dependency-cruiser.cjs
and asserts each rule fires. Excluded from typecheck, lint and `npm run arch`. Never "fix" these.
