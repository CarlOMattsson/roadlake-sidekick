package com.roadlake.sidekick.health

import android.app.Activity
import android.os.Bundle
import android.view.View
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.roadlake.sidekick.R
import com.roadlake.sidekick.SystemBarStyle
import com.roadlake.sidekick.widget.WidgetLocale
import com.roadlake.sidekick.widget.WidgetLocaleStore

/**
 * What Health Connect shows when the owner asks why Sidekick wants the permissions. Health Connect requires such a
 * screen, and opens it from its permission question and its settings. It only shows text.
 */
class PermissionsRationaleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.health_rationale)
        val texts = WidgetLocale.localized(this, WidgetLocaleStore(this).get())
        findViewById<TextView>(R.id.health_rationale_title).text = texts.getString(R.string.health_rationale_title)
        findViewById<TextView>(R.id.health_rationale_body).text = texts.getString(R.string.health_rationale_body)
        val root = findViewById<View>(R.id.health_rationale_root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        SystemBarStyle.apply(this, resources.configuration)
    }
}
