-- Herzies hatched before the tutorial (00178) and still at level 1 are taken
-- through it too, from wherever their resonance stands: they've yet to find
-- their way round the loop. 00178 left every herzie from before it out.
--
-- Apply after the attune-crystal function that knows the tutorial: an older
-- one hands a tutorial attune its rolled drops, which crystal_attune (00178)
-- then puts down without spending any drop minutes.

UPDATE public.herzies SET tutorial = true WHERE level = 1;
