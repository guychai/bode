(module (import "a" "m" (memory 2 2 shared))
  ;; a number n goes to 512 places, each a plain word and then, 64 KB further on, an atomic one
  (func (export "write") (param $n i32) (local $i i32)
    (loop $l
      (i32.store (local.get $i) (local.get $n))
      (i32.atomic.store offset=65536 (local.get $i) (local.get $n))
      (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 128))) (i32.const 65536)))))
  ;; how often the atomic word is there and the plain one before it is not yet
  (func (export "read") (param $times i32) (result i32) (local $i i32) (local $f i32) (local $bad i32)
    (loop $t (local.set $i (i32.const 0))
      (loop $l
        (local.set $f (i32.atomic.load offset=65536 (local.get $i)))
        (if (i32.lt_u (i32.load (local.get $i)) (local.get $f)) (then (local.set $bad (i32.add (local.get $bad) (i32.const 1)))))
        (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 128))) (i32.const 65536))))
      (br_if $t (local.tee $times (i32.sub (local.get $times) (i32.const 1)))))
    (local.get $bad)))
