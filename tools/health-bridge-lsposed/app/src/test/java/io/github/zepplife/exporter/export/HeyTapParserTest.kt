package io.github.zepplife.exporter.export

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class HeyTapParserTest {

    @Test
    fun normalizeWeightKg_handlesGramsAndKg() {
        assertEquals(68.4, HeyTapParser.normalizeWeightKg("68.4")!!, 0.001)
        assertEquals(68.45, HeyTapParser.normalizeWeightKg("68450")!!, 0.001)
        assertNull(HeyTapParser.normalizeWeightKg("0"))
        assertNull(HeyTapParser.normalizeWeightKg("invalid"))
    }

    @Test
    fun parseBodyFatMetadata_extractsFieldsAndFallbackResistance() {
        val json = """{"bodyFatRate":18.6,"muscleMass":52.4,"visceralFat":6,"waterRate":58.2,"boneMass":2.9,"basalMetabolism":1620,"bodyScore":86}"""
        val comp = HeyTapParser.parseBodyFatMetadata(json, "512")
        assertEquals(18.6, comp.bodyFatPct!!, 0.01)
        assertEquals(52.4, comp.muscleKg!!, 0.01)
        assertEquals(6.0, comp.visceralFat!!, 0.01)
        assertEquals(58.2, comp.moisturePct!!, 0.01)
        assertEquals(2.9, comp.boneMassKg!!, 0.01)
        assertEquals(1620, comp.basalMetabolismKcal)
        assertEquals(86, comp.bodyScore)
        assertEquals(512, comp.impedance)
    }

    @Test
    fun mapHeyTapSportMode_mapsKnownAndUnknown() {
        val run = HeyTapParser.mapHeyTapSportMode(1)
        assertEquals("run", run.first)
        assertEquals("跑步", run.second)
        val strength = HeyTapParser.mapHeyTapSportMode(12)
        assertEquals("strength", strength.first)
        assertNotNull(HeyTapParser.mapHeyTapSportMode(9999).second)
    }
}
