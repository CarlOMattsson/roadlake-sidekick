"""Triage: a run in which an AI's verdicts about Tasks are held back until the owner decides.

A run lists the Tasks to look into, an assistant writes one verdict per row, and nothing is
applied to a Task before the owner has said yes. `domain` holds the rules, `persistence` the
owner-filtered store and `retention` what is erased on a timer.
"""
