-- AwesomeOsInvariants.lean
-- Standalone, zero-import Lean 4 formal proofs for Awesome-OS core algebras.
-- Verified offline via third_party/franken_lean (fln-site-engine.wasm / Crucible kernel).

-- 0. Minimal constructive logic primitives (zero external Prelude imports)
def FFalse : Prop := (P : Prop) -> P

def FNot (P : Prop) : Prop := P -> FFalse

def FAnd (P Q : Prop) : Prop := (R : Prop) -> (P -> Q -> R) -> R

def FAnd.intro (P Q : Prop) (hp : P) (hq : Q) : FAnd P Q :=
  fun (R : Prop) (k : P -> Q -> R) => k hp hq

def FAnd.left (P Q : Prop) (h : FAnd P Q) : P :=
  h P (fun (hp : P) (_ : Q) => hp)

def FAnd.right (P Q : Prop) (h : FAnd P Q) : Q :=
  h Q (fun (_ : P) (hq : Q) => hq)

def FEq (A : Type) (x y : A) : Prop := (P : A -> Prop) -> P x -> P y

def FEq.refl (A : Type) (x : A) : FEq A x x :=
  fun (P : A -> Prop) (hx : P x) => hx

def FEq.symm (A : Type) (x y : A) (h : FEq A x y) : FEq A y x :=
  h (fun (z : A) => FEq A z x) (FEq.refl A x)

def FEq.trans (A : Type) (x y z : A) (h1 : FEq A x y) (h2 : FEq A y z) : FEq A x z :=
  h2 (fun (w : A) => FEq A x w) h1

def FEq.congrArg (A B : Type) (f : A -> B) (x y : A) (h : FEq A x y) : FEq B (f x) (f y) :=
  h (fun (z : A) => FEq B (f x) (f z)) (FEq.refl B (f x))

-- ============================================================================
-- Invariant 1: 7-Tuple Capability Meet-Semilattice (meet &) — Never Escalates
-- ============================================================================

def CapMeet (Scope : Type) (parent req : Scope -> Prop) (s : Scope) : Prop :=
  FAnd (parent s) (req s)

theorem cap_meet_le_parent (Scope : Type) (parent req : Scope -> Prop) (s : Scope)
    (h : CapMeet Scope parent req s) : parent s :=
  FAnd.left (parent s) (req s) h

theorem cap_meet_le_req (Scope : Type) (parent req : Scope -> Prop) (s : Scope)
    (h : CapMeet Scope parent req s) : req s :=
  FAnd.right (parent s) (req s) h

theorem cap_meet_comm (Scope : Type) (a b : Scope -> Prop) (s : Scope)
    (h : CapMeet Scope a b s) : CapMeet Scope b a s :=
  FAnd.intro (b s) (a s) (FAnd.right (a s) (b s) h) (FAnd.left (a s) (b s) h)

theorem cap_meet_idem (Scope : Type) (a : Scope -> Prop) (s : Scope)
    (h : a s) : CapMeet Scope a a s :=
  FAnd.intro (a s) (a s) h h

-- ============================================================================
-- Invariant 2: Strict W^X Memory Exclusivity (b8g_origin_linker.h)
-- ============================================================================

def WxSafe (Writable Executable : Prop) : Prop :=
  FNot (FAnd Writable Executable)

theorem wx_no_exec_when_writable (Writable Executable : Prop)
    (hSafe : WxSafe Writable Executable) (hw : Writable) (he : Executable) : FFalse :=
  hSafe (FAnd.intro Writable Executable hw he)

-- ============================================================================
-- Invariant 3: Exterior Wedge (^) Orthogonality & Preservation Under Meet (&)
-- ============================================================================

def Orthogonal (Key : Type) (A B : Key -> Prop) : Prop :=
  (k : Key) -> A k -> B k -> FFalse

theorem wedge_orthogonal_symm (Key : Type) (A B : Key -> Prop)
    (h : Orthogonal Key A B) : Orthogonal Key B A :=
  fun (k : Key) (hb : B k) (ha : A k) => h k ha hb

theorem wedge_preserved_by_meet (Key : Type) (A B R : Key -> Prop)
    (h : Orthogonal Key A B) : Orthogonal Key (CapMeet Key A R) B :=
  fun (k : Key) (har : CapMeet Key A R k) (hb : B k) =>
    h k (cap_meet_le_parent Key A R k har) hb

-- ============================================================================
-- Invariant 4: S^3 Unit-Quaternion / Group Conjugation Rollback
--   q* (q v q*) q = v
-- ============================================================================

theorem s3_conjugation_rollback
    (G : Type)
    (mul : G -> G -> G)
    (one : G)
    (conj : G -> G)
    (assoc : (a b c : G) -> FEq G (mul (mul a b) c) (mul a (mul b c)))
    (mul_one : (a : G) -> FEq G (mul a one) a)
    (one_mul : (a : G) -> FEq G (mul one a) a)
    (conj_left : (a : G) -> FEq G (mul (conj a) a) one)
    (q v : G)
    : FEq G (mul (mul (conj q) (mul (mul q v) (conj q))) q) v :=
  -- Step 1: (q* ((q v) q*)) q  =  q* (((q v) q*) q)
  FEq.trans G
    (mul (mul (conj q) (mul (mul q v) (conj q))) q)
    (mul (conj q) (mul (mul (mul q v) (conj q)) q))
    v
    (assoc (conj q) (mul (mul q v) (conj q)) q)
    -- Step 2: ((q v) q*) q  =  (q v) (q* q)  =  (q v) 1  =  q v
    (FEq.trans G
      (mul (conj q) (mul (mul (mul q v) (conj q)) q))
      (mul (conj q) (mul q v))
      v
      (FEq.congrArg G G (fun (x : G) => mul (conj q) x)
        (mul (mul (mul q v) (conj q)) q)
        (mul q v)
        (FEq.trans G
          (mul (mul (mul q v) (conj q)) q)
          (mul (mul q v) (mul (conj q) q))
          (mul q v)
          (assoc (mul q v) (conj q) q)
          (FEq.trans G
            (mul (mul q v) (mul (conj q) q))
            (mul (mul q v) one)
            (mul q v)
            (FEq.congrArg G G (fun (x : G) => mul (mul q v) x)
              (mul (conj q) q) one (conj_left q))
            (mul_one (mul q v)))))
      -- Step 3: q* (q v)  =  (q* q) v  =  1 v  =  v
      (FEq.trans G
        (mul (conj q) (mul q v))
        (mul (mul (conj q) q) v)
        v
        (FEq.symm G (mul (mul (conj q) q) v) (mul (conj q) (mul q v))
          (assoc (conj q) q v))
        (FEq.trans G
          (mul (mul (conj q) q) v)
          (mul one v)
          v
          (FEq.congrArg G G (fun (x : G) => mul x v)
            (mul (conj q) q) one (conj_left q))
          (one_mul v))))
