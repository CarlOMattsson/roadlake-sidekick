package com.roadlake.sidekick.companion

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.TimeZone

class OwnerDayTest {
    private val stockholm = TimeZone.getTimeZone("Europe/Stockholm")

    private fun tomorrow(at: String, zone: TimeZone) = OwnerDay.after(IsoInstant.parse(at)!!, zone, 1)

    @Test
    fun theDayIsCountedInTheGivenZone() {
        assertEquals("2026-12-12", tomorrow("2026-12-11T12:00:00Z", stockholm))
        assertEquals("2026-12-13", tomorrow("2026-12-11T23:30:00Z", stockholm))
        assertEquals("2026-12-12", tomorrow("2026-12-12T03:00:00Z", TimeZone.getTimeZone("America/New_York")))
        assertEquals("2026-12-12", OwnerDay.after(IsoInstant.parse("2026-12-11T23:30:00Z")!!, stockholm, 0))
    }

    @Test
    fun aShortALongAndALastDayAreOneDayEach() {
        assertEquals("2027-03-28", tomorrow("2027-03-27T22:30:00Z", stockholm)) // the night the clock goes forward
        assertEquals("2026-10-26", tomorrow("2026-10-24T22:30:00Z", stockholm)) // 25 October has 25 hours
        assertEquals("2027-01-01", tomorrow("2026-12-31T12:00:00Z", stockholm))
        assertEquals("2028-02-29", tomorrow("2028-02-28T12:00:00Z", stockholm))
    }
}
